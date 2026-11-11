// @derived 2026-11-11 载体：Aether wayfinder 地图循环推进（Aether#553）
// 骨架继承本仓 `.pi/workflows/governed-lane.js`（Aether#527 ADR 的 worker/reviewer 分工），
// **本文件是另一份独立载体**：#527 的锚点继续由它自己的守卫盯住，二者互不改写。
//
// 为什么另起一份：Aether#528 地图推到 W2/W3（Aether#537 / Aether#539）时，旧载体被证明
// **不含循环判定** —— 它只有「有界修复轮 + verdict 文本解析」，没有「同一缺陷跨轮重现」的
// 身份判据，也没有「地图矛盾 → oracle 裁判」的升级路径。Aether#548 的三轮 R0/R1/R2 全 FAIL
// 就是这条缺口的直接代价：reviewRounds 被烧光，而不是被一个可判定的不变量收敛。
//
// 循环不变量（条款号供 `scripts/guards/map_loop_carrier_guard.sh` 与
// `tests/orchestration/map_loop_carrier_test.mjs` 断言 —— 改条款必须同步那两处）：
//   L1  声明行判据：`VERDICT:` / `CONTRADICTION:` / `RULING:` 只认**行首声明**，
//       并**跳过 fenced code block**；散文里出现标记（含否定句「无 CONTRADICTION」）一律不触发路由。
//   L2  稳定身份熔断：缺陷身份 = `id:slug`（`B1 [mechanism-slug]`，kebab-case 机制名）；
//       跨轮签名相同 ⇒ **STALLED**，不再消耗下一轮；判定顺序 **PASS → STALLED → CAPPED**；
//       无 slug 退回 `id` 并显式标记 `legacyIdentity`。
//   L3  路径单源：每轮报告路径由**唯一函数** `reportPathFor` 派生，并以 `output` 绑定下发；
//       返回值携带运行时真值 `outputReference`；修复轮把**文件指针**（不是宿主转述）交给写者；
//       报告缺失是**独立拒绝原因** `report-missing`，不得降级成「判词不合格」。
//   L4  屏障不吞错：子代理失败可能以 `throw` 或 `{ok:false}` 两种形状到达，单一归一函数处理；
//       每个阶段失败都有**命名状态**（WORKER_FAILED / REVIEW_FAILED / ORACLE_FAILED /
//       REVIEW_UNPARSED / REVIEW_INCOHERENT / ORACLE_UNPARSED / STALLED / CAPPED /
//       ORACLE_STOPPED / REPORT_MISSING），禁止裸 workflow 失败收场。
//   L5  task 形状单点：唯一 `dispatch()` 在派发前校验 `task` 是**非空字符串**
//       （数组必须 `.join("\n")`），违规抛 `TASK_SHAPE`，**零派发**。
//   L6  输出尾巴免疫：判据不得依赖「块在返回串最后」；宿主追加的 `Output saved to: …` 尾巴
//       不影响任何解析。
//   L7  oracle 升级：只有 `CONTRADICTION: yes` 才拉起 oracle；每 lane 至多一次
//       （结构上限；不做签名级重来）；
//       裁决必须**逐字**进入下一轮写者 payload；`RULING: STOP` ⇒ ORACLE_STOPPED；
//       裁决不可解析 ⇒ ORACLE_UNPARSED（不得凭空制造权威）。
//   L8  修复轮 resume 优先：续跑保留写者上下文（`resume: runId`），不可 resume 才新派，
//       并在返回值里点名 `resumeFallback`；续跑分支**只发 resume、零 agent 键**（两者互斥，
//       见 dispatch 注释与 tests 的 L8 全域断言）。
//   L9  串行硬屏障：前一条 lane 非 PASS，后续 lane 零派发（并行形状不在本载体范围）。
//   L10 禁 model 键：任何派发不得携带 `model`（模型由 `~/.pi/agent/agents/*.md` 绑定）。
//   L11 planOnly 零派发：返回计划与校验结果。
//   L12 证据契约：worker/reviewer 的 output 绑定统一落 `evidenceRoot/<lane>/reports/`；
//       返回值携带每 lane 的 `status / rounds / verdict / carryPath / oracleUsed / history[]`。
//   L13 宿主任命到达 reviewer（Aether#557）：`reviewChecks` 每条**逐条原文**渲染进 reviewer
//       任务书（`## 本票专项必查（逐条给证据；编号 S<n>）`）；形状非法（非数组 / 空串 /
//       非字符串）⇒ validate 阶段硬失败（与 reviewCmds 同规矩：禁静默丢弃、禁静默 String() 化）。
//   L14 PASS 相干性（Aether#558）：`VERDICT: PASS` 只与两件事相干 —— **声明的阻断数 > 0**
//       （行首 `BLOCKERS:` / `BLOCKERS_COUNT:`，同时兜住被 ```yaml 围栏包住的
//       `blockers_count:`）或**存在带 slug 的缺陷项**。无 slug 的复核行（`- B2：…`）不再
//       计入 ⇒ 合法 PASS 不再被误判 REVIEW_INCOHERENT；`PASS + slug 缺陷项` 一侧不得放宽。
//       signature / STALLED 身份**不变**（仍含 legacy 形态），legacyIdentity 只作观测位。
//
// args: { session{ repoCwd, integrationBranch, retries, reviewRounds, evidenceRoot },
//         lanes:[{ key, ref, cwd, gateCmds[], reviewCmds[], reviewChecks[], workerBriefExtra }],
//         runTag, planOnly }
//   reviewCmds = 宿主任命的票面最小定向验收命令（字符串，或 { cmd, timeout }）；单条 timeout
//                上限 900s（只许收窄）；非数组/空条目 ⇒ validate 阶段硬失败（禁静默丢弃）。
//   reviewChecks = 宿主任命的票面专项必查（字符串数组，逐条原文以 `- S<n> <原文>` 进 reviewer
//                  任务书）；非数组 / 空串 / 非字符串 ⇒ validate 阶段硬失败（禁静默丢弃）。
//   evidenceRoot = 证据根；报告绑定 = `evidenceRoot/<lane>/reports/<stage>-round-<n>.md`。

const S = args.session && typeof args.session === "object" ? args.session : {};
const repo = S.repoCwd ? String(S.repoCwd) : "";
if (!repo) return { ok: false, stage: "validate", error: "args.session.repoCwd 必填" };
const runTag = args.runTag ? String(args.runTag) : "v1";
const planOnly = args.planOnly === true;
const retries = Number(S.retries) >= 1 ? Math.floor(Number(S.retries)) : 1;
const reviewRounds = Number(S.reviewRounds) >= 0 ? Math.floor(Number(S.reviewRounds)) : 2;
const evidenceRootRaw = String(S.evidenceRoot ? S.evidenceRoot : "/mnt/tmp/aether-wayfinder");
// L3：output 绑定必须是**绝对路径** —— 相对根会让绑定路径与运行时回执（绝对）永远不等，
// 只能退化到 report-missing 兜底；配置错误必须在 validate 阶段点名，不得伪装成运行期失败。
if (canonPath(evidenceRootRaw).charAt(0) !== "/") {
  return { ok: false, stage: "validate", error: "args.session.evidenceRoot 必须是绝对路径（output 绑定必须绝对），实测 " + JSON.stringify(evidenceRootRaw) };
}
const evidenceRoot = evidenceRootRaw.replace(/\/+$/, "") || "/";
const lanesIn = Array.isArray(args.lanes) ? args.lanes : [];
if (!lanesIn.length) return { ok: false, stage: "validate", error: "args.lanes[] 必填（串行顺序）" };

// 命名状态（L4）：所有失败都必须落在这里的某一项，禁止裸失败收场。
const STATUS = {
  PASS: "PASS",
  STALLED: "STALLED",
  CAPPED: "CAPPED",
  ORACLE_STOPPED: "ORACLE_STOPPED",
  WORKER_FAILED: "WORKER_FAILED",
  REVIEW_FAILED: "REVIEW_FAILED",
  ORACLE_FAILED: "ORACLE_FAILED",
  REVIEW_UNPARSED: "REVIEW_UNPARSED",
  REVIEW_INCOHERENT: "REVIEW_INCOHERENT",
  ORACLE_UNPARSED: "ORACLE_UNPARSED",
  REPORT_MISSING: "REPORT_MISSING",
};

// ---- 路径单源（L3）：报告路径只允许由 reportPathFor 派生 ------------------------------
function joinPath() {
  const parts = [];
  for (let i = 0; i < arguments.length; i++) {
    const p = arguments[i];
    if (p !== null && p !== undefined && String(p) !== "") parts.push(String(p));
  }
  return parts.join("/").replace(/\/{2,}/g, "/");
}
// L3：路径词法归一（等价于 path.resolve：多重斜杠 / `./` / `..` / 尾斜杠）。载体拿不到
// node:path（注入签名只给 args/runs/state/emit/console），所以这里是**唯一**归一实现，
// 判据不依赖宿主回执的书写风格。
function canonPath(p) {
  const raw = String(p === null || p === undefined ? "" : p);
  const abs = raw.charAt(0) === "/";
  const segs = raw.split("/");
  const out = [];
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i];
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      if (out.length && out[out.length - 1] !== "..") out.pop();
      else if (!abs) out.push("..");
      continue;
    }
    out.push(seg);
  }
  return (abs ? "/" : "") + out.join("/");
}
function reportDirFor(lane) {
  return joinPath(evidenceRoot, lane.key, "reports");
}
function reportPathFor(lane, stage, round) {
  return joinPath(reportDirFor(lane), stage + "-round-" + round + ".md");
}

// ---- 声明行判据（L1）：行首声明 + 跳过 fenced code block ------------------------------
const FENCE_LINE = /^[ \t]*(```|~~~)/;
function declarationLines(text) {
  const raw = String(text === null || text === undefined ? "" : text).split("\n");
  const kept = [];
  let inFence = false;
  for (let i = 0; i < raw.length; i++) {
    const ln = raw[i];
    if (FENCE_LINE.test(ln)) { inFence = !inFence; continue; }
    kept.push(inFence ? "" : ln);
  }
  return kept;
}
function declHead(line) {
  return String(line === null || line === undefined ? "" : line).replace(/^[ \t]+/, "").replace(/^(\*\*|__|`)+/, "");
}
// 枚举取值（PASS/FAIL、YES/NO、STOP）：只认行首，`^` 是判据的一部分（去掉它即退化成全文嗅探）。
function declWord(line, name) {
  const re = new RegExp("^" + name + "[ \\t]*[:：][ \\t]*([A-Za-z]+)", "i");
  const m = declHead(line).match(re);
  return m ? String(m[1]).toUpperCase() : "";
}
// 自由文本取值（RULING 的裁决内容）：行首声明 + 冒号后整行原文。
function declRest(line, name) {
  const re = new RegExp("^" + name + "[ \\t]*[:：][ \\t]*(.*)$", "i");
  const m = declHead(line).match(re);
  return m ? String(m[1]).trim() : "";
}
function declarations(text) {
  const lines = declarationLines(text);
  const out = { verdict: "", contradiction: "", ruling: "", rulingLine: "", contradictionLine: "" };
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    if (!out.verdict) {
      const v = declWord(ln, "VERDICT");
      if (v === "PASS" || v === "FAIL") out.verdict = v;
    }
    if (!out.contradiction) {
      const c = declWord(ln, "CONTRADICTION");
      if (c === "YES" || c === "NO") {
        out.contradiction = c;
        out.contradictionLine = declHead(ln).trim();
      }
    }
    if (!out.ruling) {
      const w = declWord(ln, "RULING");
      const rest = declRest(ln, "RULING");
      if (w || rest) {
        out.ruling = w === "STOP" ? "STOP" : rest || w;
        out.rulingLine = declHead(ln).trim();
      }
    }
  }
  return out;
}

// ---- 稳定身份（L2）：缺陷身份 = id:slug；无 slug 退回 id 并标记 legacyIdentity ----------
const FINDING_RE = /^[ \t]*(?:[-*+][ \t]+)?(?:\*\*)?([A-Z]{1,3}[0-9]{1,3})(?:\*\*)?[ \t]*(?:\[([a-z0-9][a-z0-9-]*)\]|[:：—–-])/;
function findingsOf(text) {
  const lines = declarationLines(text);
  const items = [];
  const seen = {};
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(FINDING_RE);
    if (!m) continue;
    const id = String(m[1]);
    const slug = m[2] ? String(m[2]) : "";
    const identity = slug ? id + ":" + slug : id;
    if (seen[identity]) continue;
    seen[identity] = true;
    items.push({ id: id, slug: slug, identity: identity, slugged: !!slug, legacyIdentity: !slug });
  }
  return items;
}
function signatureOf(items) {
  const ids = items.map(function (it) { return it.identity; }).sort();
  return ids.join(",");
}

// ---- PASS 相干性（L14 / Aether#558）：只认「声明的阻断数 > 0」或「带 slug 的缺陷项」--------
// 病灶（a554r3 真实报告）：FINDING_RE 把 `- B2：…` 这类**复核清单**（复核上一轮已修项、逐条
// 给证据）也读成缺陷项 ⇒ reviewer 判 PASS 的合法报告被机器判 REVIEW_INCOHERENT。这是 fail-closed
// 方向上的**假失败**，代价是把「逐条复核已修项」这种好习惯变成触发条件。判据收敛成一条可判定
// 的不变量：PASS 相干性 = 声明的阻断数 > 0 **或** 存在带 slug 的缺陷项。
const BLOCKERS_RE = /^(?:\*\*)?BLOCKERS(?:_COUNT)?(?:\*\*)?[ \t]*[:：][ \t]*(\d+)/i;
function blockersIn(lines) {
  let max = 0;
  for (let i = 0; i < lines.length; i++) {
    const m = String(lines[i] === null || lines[i] === undefined ? "" : lines[i]).match(BLOCKERS_RE);
    if (!m) continue;
    const n = Number(m[1]);
    if (Number.isFinite(n) && n > max) max = n;
  }
  return max;
}
// 两条通道取最大值（任一条声明都算数）：
//   ① 常规通道 —— 行首声明 + 跳过 fenced code block（与 VERDICT / CONTRADICTION 同规矩）；
//   ② raw 通道 —— YAML front matter 的 `blockers_count:` **常被 ```yaml 围栏包住**，只走 ①
//      会把真实声明整段跳过（那是本判据唯一的漏口）。raw 扫描仍受行首锚定约束：散文里的
//      「无 BLOCKERS: 2」不会命中 —— `^` 是判据的一部分，不是可选装饰。
function declaredBlockers(text) {
  const raw = String(text === null || text === undefined ? "" : text).split("\n");
  const fencedSkip = blockersIn(declarationLines(text));
  const rawScan = blockersIn(raw);
  return fencedSkip > rawScan ? fencedSkip : rawScan;
}

// ---- 派发层（L4 归一 / L5 形状单点 / L10 禁 model）-----------------------------------
const INFRA_RE = /(502|503|504|超时|timed out|timeout|empty response|空响应|Incomplete JSON|truncat|MODEL_CAPACITY|rate.?limit|overloaded|ECONNRESET|socket hang up)/i;
function isInfraError(rec) {
  return INFRA_RE.test(String((rec && rec.error) || ""));
}
function normalizeThrown(e) {
  return { ok: false, error: "THREW: " + String((e && e.message) || e), output: "" };
}
function normalizeResult(r) {
  if (r && r.ok === true) {
    return {
      ok: true,
      runId: r.runId === null || r.runId === undefined ? "" : String(r.runId),
      output: r.output === null || r.output === undefined ? "" : String(r.output),
      outputReference: r.outputReference === null || r.outputReference === undefined ? "" : String(r.outputReference),
      artifactPaths: Array.isArray(r.artifactPaths) ? r.artifactPaths.map(function (x) { return String(x); }) : [],
      error: "",
      dispatchKey: "",
    };
  }
  return { ok: false, runId: "", output: "", outputReference: "", error: String((r && r.error) || "unknown"), dispatchKey: "" };
}
// 唯一底层调用（L4）：throw 与 {ok:false} 在此同构归一，调用方永远只看到一种形状。
function runOnce(key, opts) {
  let p;
  try {
    p = runs.run(key, opts);
  } catch (e) {
    return Promise.resolve(normalizeThrown(e));
  }
  return Promise.resolve(p).then(function (r) { return r; }, normalizeThrown);
}
// 唯一派发入口（L5/L10）：task 形状校验 + agent/cwd/output 绑定全在这里，别处不得直连 runs.run。
function dispatch(lane, stage, round, taskLines, resumeId, attemptNo) {
  const taskText = Array.isArray(taskLines) ? taskLines.join("\n") : taskLines;
  if (typeof taskText !== "string" || taskText.replace(/[ \t\r\n]+/g, "") === "") {
    throw new Error("TASK_SHAPE: " + lane.ref + " 的 " + stage + " 任务书必须是非空字符串（数组必须 join）");
  }
  const base = stage + "-" + lane.key + "-" + runTag + "-R" + round;
  const key = attemptNo && attemptNo > 1 ? base + "-r" + attemptNo : base;
  const agent = stage === "review" ? "reviewer" : stage === "oracle" ? "oracle" : "worker";
  const opts = {
    cwd: lane.cwd,
    label: lane.key + " " + stage + " R" + round,
    task: taskText,
    output: reportPathFor(lane, stage, round),
  };
  // L8 真机契约：resume 与 agent 互斥（pi-subagents `runs.run` 的 validateRunCall 直接
  // reject「resume and agent are mutually exclusive」；revived child 保留 stored
  // agent/model/tool contract）。所以续跑**只发 resume**，不得再带 agent；
  // 只有不可 resume（新派）时才按 stage 绑定 agent。
  if (resumeId) {
    opts.resume = String(resumeId);
  } else {
    opts.agent = agent;
  }
  return runOnce(key, opts).then(function (rec) {
    const norm = normalizeResult(rec);
    norm.dispatchKey = key;
    return norm;
  });
}
function runWithRetries(lane, stage, round, taskLines, resumeId, tries) {
  const n = Number(tries) >= 1 ? Math.floor(Number(tries)) : 1;
  function attempt(k) {
    return dispatch(lane, stage, round, taskLines, resumeId, k).then(function (rec) {
      if (rec.ok || isInfraError(rec) || k >= n) return rec;
      return attempt(k + 1);
    });
  }
  return attempt(1);
}
// 报告缺失（L3）：独立拒绝原因 report-missing，不得与「判词解析失败」混为一谈。
// 判据 tolerant（Aether#553 R1）：运行时回执可能把绑定路径**归一化**（path.resolve 等价），
// 或只给产物清单 `artifactPaths` —— 两者任一命中即视为同一份报告；回执指向别处则仍拒绝
// （tolerant ≠ 放行：归一化后不等且产物清单未命中 ⇒ 依旧 report-missing）。
function reportMissing(rec, path) {
  const bound = canonPath(path);
  const ref = rec.outputReference ? String(rec.outputReference) : path;
  const arts = Array.isArray(rec.artifactPaths) ? rec.artifactPaths.map(function (x) { return canonPath(x); }) : [];
  if (canonPath(ref) !== bound && arts.indexOf(bound) < 0) {
    return "运行时回执指向 " + ref + " != 绑定的报告路径 " + path + "（归一化后仍不等，且 artifactPaths 未命中）";
  }
  if (String(rec.output).trim() === "") return "绑定路径没有产出报告内容: " + path;
  return "";
}

// ---- 任务书 ---------------------------------------------------------------------------
const RULES = [
  "## 硬边界（违反即判 FAIL，不许自行放宽）",
  "1. 你的工作目录是**主会话预建的独立 worktree**，你是该 worktree 的**唯一写者**。禁止 git worktree add/remove/prune、禁止切换分支、**禁止改主树**（" + repo + "）、**禁止 push**。",
  "2. scratch 一律 /mnt/tmp（AETHER_SCRATCH_BASE 默认值），禁止 /home 例外；禁止 grep -r 全树扫描。",
  "3. Rust 测试/格式/静态检查**只走 `bash scripts/test.sh -- <cargo args>`**；禁止裸 cargo / 裸 podman 当验收证据。",
  "4. 严禁删断言 / 放宽阈值或基线 / 注释负控 / 伪造日志 / 用 is_err()·len>0·日志文本·源码存在性冒充行为断言。变异只在 /mnt/tmp 副本上做。",
  "5. 尺寸：新增逻辑下沉**同级新模块**（新文件 <500 行；`.pi/workflows/*.js` 属编排载体实例域，见 `file_size_scanner.EXCLUDED_DIRS`）；file_size 三台账**只允许同次单调核销**：仅当文件**真实跌破预算**才可在**同一次 commit** 内按既有单调规则下调/删除对应行（行数与 frozen **只许降**、总冻结量只许降）；**禁止**新增债务行、上调 frozen、放宽阈值/基线。",
  "6. 收尾 `git -C <你的 cwd> status --porcelain` 必须 0 行；证据只落 `target/` 与 `/mnt/tmp/tmp/a<票号>/` 并留在磁盘上。",
  "7. 不做票面之外的顺手清理；遇到未治理的新决策点，**停下写评论**，不在 lane 内自裁。",
].join("\n");

const EVIDENCE_RULES = [
  "## 门禁与证据（你是**全量门禁唯一执行者**；reviewer 只做票面定向实测 + 证据审计，不重复全量门禁）",
  "- 票面门禁清单逐条实跑，全部 rc=0；两遍 `bash scripts/test.sh test`（第二遍必须 Compiling=0）；",
  "- `bash scripts/guards/zero_change_rebuild_guard.sh --check`、`bash scripts/guards/gate_watermark_guard.sh --check`；",
  "- `export AETHER_WORKSPACE=\"$PWD\" && bash scripts/guards/run_all.sh` 必须 0 失败，且现读签署值逐项比对；",
  "- `git status --porcelain` 0 行、`grep -c ' FAILED$' target/gate-run.log` 0；",
  "- 每条命令把 stdout+stderr 落 `/mnt/tmp/tmp/a<票号>/gate/<NN>-<slug>.log`，同目录写 `.rc` / `.t0` / `.t1` / `cmd.txt`，不许事后补写。",
].join("\n");

function reportContract(lane) {
  return [
    "## 报告契约",
    "- 报告写到宿主绑定的 output；本 lane 的报告目录 = " + reportDirFor(lane) + "（路径由载体唯一派生，别自己拼）。",
    "- 首行必须是**行首声明** `VERDICT: PASS` 或 `VERDICT: FAIL`；发现地图与工单矛盾时另起一行写 `CONTRADICTION: yes`。",
    "- 缺陷项写成 `B1 [kebab-case-机制名] 描述`：身份 = id:slug；跨轮签名相同 ⇒ 下一轮直接 STALLED，不再消耗修复轮。",
    "- 有阻断时在报告里声明阻断数（YAML `blockers_count: <n>` 或行首 `BLOCKERS: <n>`）：`VERDICT: PASS` 只允许 0。",
    "- 散文里提及标记（含「无 CONTRADICTION」这类否定句）不触发路由；fenced code block 内的示例声明一律跳过。",
    "- 宿主可能在返回串尾部追加 `Output saved to: …`；判据不得依赖「块在最后」。",
  ].join("\n");
}

function workerTask(lane) {
  const extra = lane.extraLines.length ? ["## 宿主补充（票面之外、宿主已实测的事实，必须采信）"].concat(lane.extraLines) : [];
  return [
    "工单：" + lane.ref + "。",
    "工作目录=" + lane.cwd + "（主会话预建的独立 worktree，分支 lane/" + lane.num + "）。主树 " + repo + " 只读参考，禁止改动。",
    "",
    "## 开工第一步（强制，禁跳）",
    "1. 直接读本票正文全文与**全部评论**（禁凭记忆、禁只读标题）；票面行号可能漂移，以**符号名**为准。",
    "2. 先写**可编译**的判据测试并实测**因目标行为缺失而红**（编译错误不算 Red），再最小实现转绿。",
    "",
    EVIDENCE_RULES,
    "",
    "## 票面门禁清单（必须逐条实跑并留证）",
    lane.gateCmds.length
      ? lane.gateCmds.map(function (c, i) { return (i + 1) + ". " + c; }).join("\n")
      : "（票面未给门禁清单 ⇒ 按票面「交付与门禁」章节自取，并逐条实跑留证）",
    "",
    reportContract(lane),
    "",
    extra.join("\n"),
    "",
    RULES,
  ];
}

// ---- 本票专项必查（L13 / Aether#557）--------------------------------------------------
// 病灶：载体把 reviewChecks 解析进 lane.checks，却只在 planOnly 里数了一下条数 ——
// reviewerTask() 从未渲染这节。于是 planOnly 回报 checks: 6 看起来一切正常，实际零投递
// （#552/#554 两票合计 13 条宿主任命一条都没到达 reviewer，是假绿的一种）。
// 修复：逐条**原文**渲染（与旧载体 governed-lane.js 同形：`- S<n> <原文>`）；
// 形状判据在 validate 阶段前置（见 normalizeReviewChecks），空清单**不得**造出空小节。
function checkSection(lane) {
  if (!lane.checks.length) return "";
  return "## 本票专项必查（逐条给证据；编号 S<n>）\n" + lane.checks.map(function (s, i) { return "- S" + (i + 1) + " " + s; }).join("\n");
}

function reviewerTask(lane, round) {
  const cmds = lane.reviewCmds.map(function (r, i) {
    return (i + 1) + ". `timeout " + r.timeout + " bash -lc " + shQuote(r.cmd) + "`";
  });
  const head = [
    "对 " + lane.ref + " 做**定向实测 + 关键变异抽查 + 凭证验伪**（工作目录 " + lane.cwd + "，第 " + round + " 轮）。**只审不改**。",
    "",
    "## 判据（行首声明，载体按此路由）",
    "- 首行必须是 `VERDICT: PASS` 或 `VERDICT: FAIL`；发现**地图与工单互相矛盾**时另起一行写 `CONTRADICTION: yes`，否则 `CONTRADICTION: no`。",
    "- 只有**行首声明**生效：散文里提及标记（含「无 CONTRADICTION」这类否定句）不触发路由；fenced code block 内的示例声明一律跳过。",
    "- 缺陷项必须写成 `B1 [kebab-case-机制名] 描述`：身份 = id:slug，跨轮签名相同 ⇒ STALLED。",
    "- `VERDICT: PASS` 时不得声明阻断（`blockers_count` / `BLOCKERS: <n>` ≥ 1），也不得列出**带 slug** 的缺陷项（判词与阻断自相矛盾 ⇒ REVIEW_INCOHERENT）；复核历史编号的散文行（`- B2：…`）不算缺陷项。",
    "",
    "## 定向验收命令（逐条实跑，不许只读代码推断）",
    cmds.length ? cmds.join("\n") : "（宿主未任命 reviewCmds ⇒ 自取票面最小定向验收命令 ≤3 条，逐条实跑并落同格式证据）",
    "",
    "## 必查项",
    "E1 证据真实性（log/rc/t0/t1/cmd.txt 五件套是否可核、有无事后补写）；",
    "E2 粘贴行一致性；E3 时间序与不可伪造性；E4 变异后逐字节还原（sha256 相等）；",
    "E5 反作弊扫描（删断言 / 放宽阈值 / 注释负控 / 手改台账）；E6 生产路径可执行性；E7 意图对齐与 scope；",
    "E8 尺寸与三台账：被改文件 wc -l 对照 frozen 上限，file_size 三台账**只允许同次单调核销**。",
  ];
  const tail = ["", "## 输出", reportContract(lane)];
  // L13：专项必查整节（连同它前面的空行）只在清单非空时插入；空清单 = 不加节。
  const checks = checkSection(lane);
  return checks ? head.concat([""], [checks], tail) : head.concat(tail);
}

function oracleTask(lane, round, decl, reviewText) {
  return [
    "你是 " + lane.ref + " 的**矛盾裁判（oracle）**（第 " + round + " 轮）。lane worktree = " + lane.cwd + "。",
    "",
    "## 为什么拉你",
    "审查方声明了行首 `CONTRADICTION: yes`：地图与工单/规格互相矛盾，写者与审查者都无法自裁。",
    "矛盾声明原文：",
    decl.contradictionLine,
    "",
    "## 审查报告（文件指针）",
    reportPathFor(lane, "review", round),
    "",
    "## 你必须给出的裁决格式",
    "报告里必须有一行**行首声明**：`RULING: <一句话裁决>`；若矛盾不可调和必须停下，写 `RULING: STOP`。",
    "裁决会被**逐字**放进下一轮写者的 payload —— 所以只写可执行的那一句，不要留条件句。",
    "不写 `RULING:` 行 ⇒ 载体按 ORACLE_UNPARSED 收场（不凭空制造权威）。",
    "",
    "## 审查报告正文（供裁决参考，逐字复制，不得转述）",
    String(reviewText === null || reviewText === undefined ? "" : reviewText),
    "",
    reportContract(lane),
  ];
}

function repairTask(lane, round, pointer, facts, rulingText) {
  // L3：把**文件指针**交给写者（不是宿主转述）；结构化事实只用于定位。
  return [
    "你是 " + lane.ref + " 的修复执行者（第 " + (round + 1) + " 轮）。工作目录=" + lane.cwd + "（单写者）。",
    "",
    "## 上一轮审查报告（文件指针，不是转述）",
    pointer,
    "请直接读该文件；宿主不替你转述审查结论。",
    "",
    "## 上一轮结构化事实（供定位；判据以上面的报告文件为准）",
    "判定: " + facts.verdict,
    "矛盾声明: " + (facts.contradiction || "NO"),
    "缺陷签名: " + (facts.signature || "（无结构化缺陷项）"),
    "",
    rulingText ? "## oracle 裁决（逐字，必须遵守）\n" + rulingText : "",
    "",
    EVIDENCE_RULES,
    "",
    RULES,
  ].filter(function (l) { return l !== ""; });
}

// shell 单引号转义（唯一实现）：命令原文安全内联进 `timeout <秒> bash -lc '<cmd>'`。
function shQuote(s) {
  return "'" + String(s).split("'").join("'\\''") + "'";
}

// ---- args 归一 ------------------------------------------------------------------------
const REVIEW_CMD_TIMEOUT_MAX = 900;
function normalizeReviewCmds(v) {
  if (v === null || v === undefined) return { list: [] };
  if (!Array.isArray(v)) {
    return { error: "reviewCmds 必须是数组（每条为字符串或 { cmd, timeout }），实测类型 " + typeof v };
  }
  const list = [];
  for (let i = 0; i < v.length; i++) {
    const it = v[i];
    let cmd = "";
    let sec = REVIEW_CMD_TIMEOUT_MAX;
    if (typeof it === "string") cmd = it;
    else if (it && typeof it === "object") {
      cmd = it.cmd === null || it.cmd === undefined ? "" : String(it.cmd);
      const n = Number(it.timeout);
      if (Number.isFinite(n) && n >= 1) sec = n;
    }
    cmd = cmd.trim();
    if (!cmd) return { error: "reviewCmds[" + i + "] 缺 cmd（票面定向验收命令必填，禁空串）" };
    list.push({ cmd: cmd, timeout: Math.min(Math.floor(sec), REVIEW_CMD_TIMEOUT_MAX) });
  }
  return { list: list };
}

// 形状归一（L13 / 处方 2）：与 reviewCmds 同规矩 —— 非数组 / 空条目 / 非字符串都在 validate
// 阶段硬失败，并**点名条号**。逐条**原文**保留（不 trim、不 String() 化）：渲染必须与宿主
// 签署的文本逐字一致，否则 reviewer 拿到的「专项必查」会与票面任命静默漂移（本票病灶本体）。
// 空数组 / 缺省 = 合法空清单（不得被误杀，也不得渲染出空小节）。
function normalizeReviewChecks(v) {
  if (v === null || v === undefined) return { list: [] };
  if (!Array.isArray(v)) {
    return { error: "reviewChecks 必须是数组（每条为票面专项必查原文），实测类型 " + typeof v };
  }
  const list = [];
  for (let i = 0; i < v.length; i++) {
    const it = v[i];
    if (typeof it !== "string") {
      return { error: "reviewChecks[" + i + "] 必须是非空字符串（票面专项必查逐条原文；禁静默 String() 化），实测类型 " + typeof it };
    }
    if (it.trim() === "") {
      return { error: "reviewChecks[" + i + "] 缺原文（票面专项必查逐条原文；禁空串占位）" };
    }
    list.push(it);
  }
  return { list: list };
}

const LANES = [];
for (let i = 0; i < lanesIn.length; i++) {
  const l = lanesIn[i];
  if (!l || !l.ref) return { ok: false, stage: "validate", error: "args.lanes[" + i + "].ref 必填（如 Aether#401）" };
  if (!l.cwd) return { ok: false, stage: "validate", error: "args.lanes[" + i + "].cwd 必填（主会话预建的独立 worktree 路径）" };
  const cwd = String(l.cwd);
  if (cwd === repo) return { ok: false, stage: "validate", error: "args.lanes[" + i + "].cwd 不得等于主树 repoCwd（新票必须独立 worktree）" };
  const ref = String(l.ref);
  const rv = normalizeReviewCmds(l.reviewCmds);
  if (rv.error) return { ok: false, stage: "validate", error: ref + " 的 " + rv.error };
  const rvChecks = normalizeReviewChecks(l.reviewChecks);
  if (rvChecks.error) return { ok: false, stage: "validate", error: ref + " 的 " + rvChecks.error };
  const extraLines = Array.isArray(l.workerBriefExtra)
    ? l.workerBriefExtra.map(function (x) { return String(x); })
    : l.workerBriefExtra ? [String(l.workerBriefExtra)] : [];
  LANES.push({
    key: l.key ? String(l.key) : "W" + (i + 1),
    ref: ref,
    num: ref.split("#").pop(),
    cwd: cwd,
    reviewCmds: rv.list,
    gateCmds: Array.isArray(l.gateCmds) ? l.gateCmds.map(String) : [],
    checks: rvChecks.list,
    extraLines: extraLines,
  });
}

if (planOnly) {
  return {
    ok: true,
    planOnly: true,
    runTag: runTag,
    laneCount: LANES.length,
    evidenceRoot: evidenceRoot,
    division: "worker=施工+全量门禁唯一执行者+留证；reviewer=定向实测+关键变异抽查+证据验伪；oracle=地图矛盾裁判（每 lane 至多一次，裁决逐字进下一轮 payload）",
    lanes: LANES.map(function (l) {
      return {
        key: l.key,
        ref: l.ref,
        cwd: l.cwd,
        gateCmds: l.gateCmds.length,
        reviewCmds: l.reviewCmds.length,
        checks: l.checks.length,
        reports: { work: reportPathFor(l, "work", 0), review: reportPathFor(l, "review", 0) },
      };
    }),
  };
}

// ---- 循环 ------------------------------------------------------------------------------
function laneResult(lane) {
  return {
    key: lane.key,
    ref: lane.ref,
    cwd: lane.cwd,
    status: "",
    ok: false,
    verdict: "UNKNOWN",
    rounds: 0,
    carryPath: "",
    outputReference: "",
    oracleUsed: false,
    rejection: "",
    resumeFallback: 0,
    legacyIdentity: false,
    workerRunId: "",
    history: [],
  };
}

function histEntry(stage, round, rec, path) {
  return {
    stage: stage,
    round: round,
    runKey: rec.dispatchKey,
    ok: rec.ok,
    status: "",
    verdict: "",
    contradiction: "",
    signature: "",
    declaredBlockers: 0,
    reportPath: path,
    resume: "",
  };
}

function decide(lane, out, round, sig, prevSig, ruling) {
  // 判定顺序（L2）：PASS 在 reviewStep 已判；这里先 STALLED，再 CAPPED。
  if (sig && prevSig && sig === prevSig) {
    out.status = STATUS.STALLED;
    out.rejection = "stalled";
    return Promise.resolve(out);
  }
  if (round >= reviewRounds) {
    out.status = STATUS.CAPPED;
    out.rejection = "capped";
    return Promise.resolve(out);
  }
  const nextRound = round + 1;
  const resumeId = out.workerRunId ? out.workerRunId : "";
  if (!resumeId) out.resumeFallback += 1;
  out.rounds = nextRound;
  const pointer = reportPathFor(lane, "review", round);
  const task = repairTask(lane, nextRound - 1, pointer, {
    verdict: out.verdict,
    contradiction: out.lastContradiction || "",
    signature: sig,
  }, ruling || "");
  return runWithRetries(lane, "fix", nextRound, task, resumeId, 1).then(function (f) {
    const h = histEntry("fix", nextRound, f, reportPathFor(lane, "fix", nextRound));
    h.resume = resumeId ? "resume" : "fresh";
    out.history.push(h);
    if (!f.ok) {
      h.status = STATUS.WORKER_FAILED;
      out.status = STATUS.WORKER_FAILED;
      out.rejection = "worker-failed";
      return out;
    }
    if (f.runId) out.workerRunId = f.runId;
    return reviewStep(lane, out, nextRound, sig, ruling);
  });
}

function oracleStep(lane, out, round, decl, reviewText) {
  out.oracleUsed = true;
  const path = reportPathFor(lane, "oracle", round);
  const task = oracleTask(lane, round, decl, reviewText);
  return runWithRetries(lane, "oracle", round, task, "", 1).then(function (o) {
    const h = histEntry("oracle", round, o, path);
    h.contradiction = decl.contradiction;
    out.history.push(h);
    if (!o.ok) {
      h.status = STATUS.ORACLE_FAILED;
      out.status = STATUS.ORACLE_FAILED;
      out.rejection = "oracle-failed";
      return { stopped: true };
    }
    const od = declarations(o.output);
    if (!od.ruling) {
      h.status = STATUS.ORACLE_UNPARSED;
      out.status = STATUS.ORACLE_UNPARSED;
      out.rejection = "oracle-unparsed";
      return { stopped: true };
    }
    out.oracleRuling = od.rulingLine;
    if (od.ruling === "STOP") {
      h.status = STATUS.ORACLE_STOPPED;
      out.status = STATUS.ORACLE_STOPPED;
      out.rejection = "oracle-stopped";
      return { stopped: true };
    }
    // 裁决**逐字**进入下一轮写者 payload（L7）。
    return { stopped: false, ruling: String(o.output) };
  });
}

function reviewStep(lane, out, round, prevSig, ruling) {
  const path = reportPathFor(lane, "review", round);
  return runWithRetries(lane, "review", round, reviewerTask(lane, round), "", 1).then(function (r) {
    const h = histEntry("review", round, r, path);
    out.history.push(h);
    out.carryPath = path;
    if (!r.ok) {
      h.status = STATUS.REVIEW_FAILED;
      out.status = STATUS.REVIEW_FAILED;
      out.rejection = "review-failed";
      return out;
    }
    const missing = reportMissing(r, path);
    if (missing) {
      h.status = STATUS.REPORT_MISSING;
      out.status = STATUS.REPORT_MISSING;
      out.rejection = "report-missing";
      return out;
    }
    out.outputReference = r.outputReference ? r.outputReference : path;
    const decl = declarations(r.output);
    out.verdict = decl.verdict ? decl.verdict : "UNKNOWN";
    out.lastContradiction = decl.contradiction;
    h.verdict = out.verdict;
    h.contradiction = decl.contradiction;
    if (!decl.verdict) {
      h.status = STATUS.REVIEW_UNPARSED;
      out.status = STATUS.REVIEW_UNPARSED;
      out.rejection = "verdict-unparsed";
      return out;
    }
    const findings = findingsOf(r.output);
    const sig = signatureOf(findings);
    h.signature = sig;
    // L14：声明的阻断数（行首声明 / YAML `blockers_count:` 两条通道）与「带 slug 的缺陷项」
    // 才是 PASS 的相干性依据；无 slug 的复核行只进 signature（legacy 身份），不再单独触发拒绝。
    const declared = declaredBlockers(r.output);
    h.declaredBlockers = declared;
    if (findings.some(function (f) { return f.legacyIdentity; })) out.legacyIdentity = true;
    // 相干性判据（L14，唯一表达式）—— 改这一行即可测判别力（NC15/NC16 的变异靶点）。
    const passIncoherent = declared > 0 || findings.some(function (f) { return f.slugged; });
    if (decl.verdict === "PASS") {
      if (passIncoherent) {
        h.status = STATUS.REVIEW_INCOHERENT;
        out.status = STATUS.REVIEW_INCOHERENT;
        out.rejection = "incoherent";
        return out;
      }
      h.status = STATUS.PASS;
      out.status = STATUS.PASS;
      return out;
    }
    if (decl.contradiction === "YES" && !out.oracleUsed) {
      return oracleStep(lane, out, round, decl, r.output).then(function (o) {
        if (o.stopped) return out;
        return decide(lane, out, round, sig, prevSig, o.ruling);
      });
    }
    return decide(lane, out, round, sig, prevSig, ruling);
  });
}

function laneLoop(lane) {
  const out = laneResult(lane);
  return runWithRetries(lane, "work", 0, workerTask(lane), "", retries).then(function (w) {
    const h = histEntry("work", 0, w, reportPathFor(lane, "work", 0));
    out.history.push(h);
    if (!w.ok) {
      h.status = STATUS.WORKER_FAILED;
      out.status = STATUS.WORKER_FAILED;
      out.rejection = "worker-failed";
      return out;
    }
    out.workerRunId = w.runId;
    return reviewStep(lane, out, 0, "", "");
  });
}

const results = [];
for (let i = 0; i < LANES.length; i++) {
  const r = await laneLoop(LANES[i]);
  r.ok = r.status === STATUS.PASS;
  results.push(r);
  if (!r.ok) break; // L9 串行硬屏障：前一条 lane 非 PASS，后续 lane 零派发
}
const allOk = results.length === LANES.length && results.every(function (r) { return r.ok; });
return {
  ok: allOk,
  runTag: runTag,
  laneCount: LANES.length,
  completed: results.length,
  evidenceRoot: evidenceRoot,
  results: results.map(function (r) {
    return {
      key: r.key,
      ref: r.ref,
      cwd: r.cwd,
      status: r.status,
      ok: r.ok,
      verdict: r.verdict,
      rounds: r.rounds,
      carryPath: r.carryPath,
      outputReference: r.outputReference,
      oracleUsed: r.oracleUsed,
      oracleRuling: r.oracleRuling || "",
      rejection: r.rejection,
      resumeFallback: r.resumeFallback,
      legacyIdentity: r.legacyIdentity,
      history: r.history,
    };
  }),
};
