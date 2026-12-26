// @derived 2026-11-11 载体：LivingMemory D1 真实交付循环（地图 LivingMemory#130 / #135）
//
// 本地工具，**不进仓库**（`.pi/workflows/` 已在 .gitignore）。模拟器腿在仓外
// `pi-workflow-simulator/scenarios/r15-delivery/`（12 条，改本脚本必须重跑并重锚摘要）。
//
// 形状：每 Lane = worker → reviewer 有界循环（失败→修复→复审），地图矛盾才拉 oracle；多 Lane 串行硬屏障。
//
// ## 循环不变量（改一行就要同步 r15 场景）
//   L1  声明行判据：`VERDICT:` / `CONTRADICTION:` / `RULING:` 只认**行首声明**并**跳过 fenced 块**；
//       散文提及（含「无 CONTRADICTION」这类否定句）一律不触发路由。
//   L2  稳定身份熔断：缺陷身份 = `id:slug`（`B1 [kebab-case-机制名]`）；跨轮签名相同 ⇒ STALLED，
//       判定顺序 PASS → STALLED → CAPPED；无 slug 退回 `id` 并标 `legacyIdentity`。
//   L3  路径单源：报告路径只由 `reportPathFor` 派生并以 `output` 绑定下发；修复轮把**文件指针**
//       （不是宿主转述）交给写者；报告缺失是独立拒绝原因 `report-missing`，不降级成「判词不合格」。
//   L4  屏障不吞错：子代理失败可能以 `throw` 或 `{ok:false}` 到达，唯一归一函数处理；
//       每个阶段失败都有命名状态，禁止裸 workflow 失败收场。
//   L5  task 形状单点：唯一 `dispatch()` 在派发前校验 `task` 是非空**字符串**（数组必须 join）。
//   L6  输出尾巴免疫：宿主追加的 `Output saved to: …` 不影响任何解析。
//   L7  oracle 升级：只有 `CONTRADICTION: yes` 才拉 oracle，每 lane 至多一次；裁决**逐字**进下一轮
//       写者 payload；`RULING: STOP` ⇒ ORACLE_STOPPED；不可解析 ⇒ ORACLE_UNPARSED。
//   L8  修复轮 resume 优先：`resume: runId` 续跑且**只发 resume、零 agent 键**（真机二者互斥）。
//   L9  串行硬屏障：前一条 lane 非 PASS，后续 lane 零派发。
//   L10 禁 model 键：任何派发不得带 `model`（模型由 `~/.pi/agent/agents/*.md` 绑定）。
//   L11 planOnly 零派发：只返回校验结果与派生路径。
//   L12 分工铁律：worker = 施工 + 全量门禁唯一执行者 + 留证；reviewer = 凭证验伪 / 偏离 / 意图对齐，
//       **不重跑全量门禁**；oracle = 地图矛盾裁判。
//
// args: { runTag, planOnly,
//         session: { repoCwd, evidenceRoot, reviewRounds },
//         lanes: [{ key, ref, cwd, authorityPaths[], gateCmds[], reviewCmds[], briefLines[] }] }

const S = args.session && typeof args.session === "object" ? args.session : {};
const repo = S.repoCwd ? String(S.repoCwd) : "";
if (!repo) return { ok: false, stage: "validate", error: "args.session.repoCwd 必填" };
const runTag = args.runTag ? String(args.runTag) : "v1";
const planOnly = args.planOnly === true;
const reviewRounds = Number(S.reviewRounds) >= 0 ? Math.floor(Number(S.reviewRounds)) : 2;
const evidenceRootRaw = String(S.evidenceRoot ? S.evidenceRoot : "/mnt/tmp/evidence/lm-wayfinder");
if (canonPath(evidenceRootRaw).charAt(0) !== "/") {
  return { ok: false, stage: "validate", error: "args.session.evidenceRoot 必须是绝对路径，实测 " + JSON.stringify(evidenceRootRaw) };
}
const evidenceRoot = evidenceRootRaw.replace(/\/+$/, "") || "/";
const lanesIn = Array.isArray(args.lanes) ? args.lanes : [];
if (!lanesIn.length) return { ok: false, stage: "validate", error: "args.lanes[] 必填" };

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

// ---- 路径单源（L3） -------------------------------------------------------------------
function joinPath() {
  const parts = [];
  for (let i = 0; i < arguments.length; i++) {
    const p = arguments[i];
    if (p !== null && p !== undefined && String(p) !== "") parts.push(String(p));
  }
  return parts.join("/").replace(/\/{2,}/g, "/");
}
// 载体拿不到 node:path：这里是唯一词法归一实现（多重斜杠 / `.` / `..` / 尾斜杠）。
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

// ---- 声明行判据（L1） -----------------------------------------------------------------
const FENCE = /^[ \t]*(```|~~~)/;
function declarationLines(text) {
  const raw = String(text === null || text === undefined ? "" : text).split("\n");
  const kept = [];
  let inFence = false;
  for (let i = 0; i < raw.length; i++) {
    if (FENCE.test(raw[i])) {
      inFence = !inFence;
      continue;
    }
    kept.push(inFence ? "" : raw[i]);
  }
  return kept;
}
function declHead(line) {
  return String(line === null || line === undefined ? "" : line)
    .replace(/^[ \t]+/, "")
    .replace(/^(\*\*|__|`)+/, "");
}
function declWord(line, name) {
  const m = declHead(line).match(new RegExp("^" + name + "[ \\t]*[:：][ \\t]*([A-Za-z]+)", "i"));
  return m ? String(m[1]).toUpperCase() : "";
}
// 数量声明（`BLOCKERS: 3` / `blockers_count: 0`）：行首、非 fenced。
function declNumber(line, name) {
  const m = declHead(line).match(new RegExp("^" + name + "[ \\t]*[:：][ \\t]*([0-9]+)", "i"));
  return m ? Number(m[1]) : null;
}
function declRest(line, name) {
  const m = declHead(line).match(new RegExp("^" + name + "[ \\t]*[:：][ \\t]*(.*)$", "i"));
  return m ? String(m[1]).trim() : "";
}
function declarations(text) {
  const lines = declarationLines(text);
  const out = { verdict: "", contradiction: "", ruling: "", contradictionLine: "", blockers: null };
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
    if (out.blockers === null) {
      const b = declNumber(ln, "BLOCKERS");
      if (b !== null) out.blockers = b;
      else {
        const bc = declNumber(ln, "blockers_count");
        if (bc !== null) out.blockers = bc;
      }
    }
    if (!out.ruling) {
      const w = declWord(ln, "RULING");
      const rest = declRest(ln, "RULING");
      if (w || rest) out.ruling = w === "STOP" ? "STOP" : rest || w;
    }
  }
  return out;
}

// ---- 稳定身份（L2） -------------------------------------------------------------------
// 缺陷项判据：只认**阻断项** `B1 [mechanism-slug]` / `B1: …` / `B1 - …`（横线后必须空白）。
// 两次真机误判（LivingMemory#170 r0 的 `P2-1 [slug]`、#167 r1 的 `N1 [slug]`）说明：
// 「任何 `字母+数字 [slug]`」都不是缺陷身份 —— 评审用 N*/P* 写非阻断观察。身份必须由契约声明
// （`B` 前缀）或 `BLOCKERS: n` 声明行决定，取不到声明就只信 B 前缀项。
// 标题前缀（`### B1 [slug] …`）也是真机写法（LivingMemory#172 r0）：不加会让阻断项解析成 0 条。
const FINDING = /^(?:[ \t]*#{1,6}[ \t]+)?[ \t]*(?:[-*+][ \t]+)?(?:\*\*)?(B[0-9]{1,3})(?:\*\*)?[ \t]*(?:\[([a-z0-9][a-z0-9-]*)\]|[:：]|[—–-][ \t]+)/;
function findingsOf(text) {
  const lines = declarationLines(text);
  const items = [];
  const seen = {};
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(FINDING);
    if (!m) continue;
    const identity = m[2] ? String(m[1]) + ":" + String(m[2]) : String(m[1]);
    if (seen[identity]) continue;
    seen[identity] = true;
    items.push({ identity: identity, legacyIdentity: !m[2] });
  }
  return items;
}
function signatureOf(items) {
  return items
    .map(function (it) {
      return it.identity;
    })
    .sort()
    .join(",");
}

// ---- 派发层（L4 / L5 / L8 / L10） -----------------------------------------------------
function normalizeThrown(e) {
  return { ok: false, runId: "", output: "", outputReference: "", artifactPaths: [], error: "THREW: " + String((e && e.message) || e) };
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
    };
  }
  return { ok: false, runId: "", output: "", outputReference: "", artifactPaths: [], error: String((r && r.error) || "unknown") };
}
function runOnce(key, opts) {
  let p;
  try {
    p = runs.run(key, opts);
  } catch (e) {
    const bad = normalizeThrown(e);
    bad.dispatchKey = key;
    return Promise.resolve(bad);
  }
  return Promise.resolve(p).then(function (r) {
    const norm = normalizeResult(r);
    norm.dispatchKey = key;
    return norm;
  }, function (e) {
    const bad = normalizeThrown(e);
    bad.dispatchKey = key;
    return bad;
  });
}
// 唯一派发入口（L5/L8/L10）：task 形状校验 + agent/resume 互斥 + output 绑定全在这里，
// work / review / fix / oracle 四个阶段都必须走这里，别处不得直连 runs.run。
function launch(lane, stage, round, taskLines, resumeId) {
  const taskText = Array.isArray(taskLines) ? taskLines.join("\n") : taskLines;
  if (typeof taskText !== "string" || taskText.replace(/[ \t\r\n]+/g, "") === "") {
    throw new Error("TASK_SHAPE: " + lane.ref + " 的 " + stage + " 任务书必须是非空字符串（数组必须 join）");
  }
  const key = stage + "-" + lane.key + "-" + runTag + "-R" + round;
  const opts = {
    cwd: lane.cwd,
    label: lane.key + " " + stage + " R" + round,
    task: taskText,
    output: reportPathFor(lane, stage, round),
  };
  // L8 真机契约：resume 与 agent 互斥（revived child 保留 stored agent/model/tool contract）。
  if (resumeId) opts.resume = String(resumeId);
  else opts.agent = stage === "review" ? "reviewer" : stage === "oracle" ? "oracle" : "worker";
  return runOnce(key, opts);
}
function reportMissing(rec, path) {
  const bound = canonPath(path);
  const ref = rec.outputReference ? String(rec.outputReference) : path;
  const arts = rec.artifactPaths.map(canonPath);
  if (canonPath(ref) !== bound && arts.indexOf(bound) < 0) {
    return "运行时回执指向 " + ref + " != 绑定的报告路径 " + path;
  }
  if (String(rec.output).trim() === "") return "绑定路径没有产出报告内容: " + path;
  return "";
}

// ---- 任务书 ---------------------------------------------------------------------------
const RULES = [
  "## 硬边界（违反即判 FAIL）",
  "1. 你的工作目录是**主会话预建的独立 worktree**，你是唯一写者：禁 git worktree add/remove/prune、禁切分支、禁改主树（" + repo + "）、禁 push/merge/关单。",
  "2. 生产零动作：不部署、不重启容器、不写生产库、不改生产 config；需要生产动作就停下报告。",
  "3. scratch 与证据一律 /mnt/tmp，**禁 /tmp**；禁 `grep -r` 全树扫描，按需 read/grep 目标目录。",
  "4. Rust 门禁只走 `cd backend && bash scripts/test.sh <mode>`；裸 cargo / 裸 podman 不算验收证据。",
  "5. 严禁删断言 / 放宽阈值或基线 / 注释负控 / 伪造日志 / 用 is_err()·len>0·日志文本·源码存在性冒充行为断言；变异只在 /mnt/tmp 副本上做。",
  "6. 尺寸：新文件 ≤300 行（300~500 警戒，>500 必须拆）；已 ≥500 行的文件不得再堆新逻辑，下沉同级新模块。",
  "7. 真实私人数据（pi 会话文件 / 生产库）只可本地只读处理：**禁止**把其正文发给任何模型或网络，提取与重建器必须 LLM-free。",
  "8. 不做票面之外的顺手清理；遇到票面未覆盖的新决策点，停下写评论，不在 lane 内自裁。",
].join("\n");

const EVIDENCE_RULES = [
  "## 门禁与证据（你是**全量门禁唯一执行者**；reviewer 只验凭证，不重跑门禁）",
  "- 逐条实跑票面门禁，rc 全 0；每条命令把 stdout+stderr 落 /mnt/tmp/evidence/<lane>/gate/<NN>-<slug>.log，同目录写 .rc / .t0 / .t1 / cmd.txt，禁事后补写。",
  "- 生产路径可执行证据 = **真实命令 + 真实产物**（计数、摘要、回读值），不是「应该能跑」的推断。",
].join("\n");

function reportContract(lane) {
  return [
    "## 报告契约",
    "- 报告写到宿主绑定的 output；本 lane 报告目录 = " + reportDirFor(lane) + "（由载体唯一派生，别自己拼路径）。",
    "- 首行必须是行首声明 `VERDICT: PASS` 或 `VERDICT: FAIL`；认定地图与工单矛盾且无法自裁时另起一行写 `CONTRADICTION: yes`。",
    "- 缺陷项写成 `B1 [kebab-case-机制名] 描述`：身份 = id:slug；跨轮同签名 ⇒ 下一轮直接 STALLED。",
    "- 散文里提及标记（含「无 CONTRADICTION」这类否定句）不触发路由；fenced 块内的示例声明一律跳过。",
    "- 宿主可能在返回串尾部追加 `Output saved to: …`；判据不得依赖「块在最后」。",
  ].join("\n");
}

function workerTask(lane) {
  const authority = lane.authorityPaths.length
    ? ["## 必读权威（开工第一步，禁凭记忆）"].concat(lane.authorityPaths.map(function (p, i) { return i + 1 + ". " + p; }))
    : [];
  const extra = lane.briefLines.length ? ["## 宿主施工要点"].concat(lane.briefLines) : [];
  return [
    "工单：" + lane.ref + "。工作目录=" + lane.cwd + "（主会话预建的唯一 worktree）。主树 " + repo + " 只读参考。",
    "",
    "## 开工第一步（强制）",
    "1. 直接读本票正文**全文与全部评论**（禁凭记忆、禁只读标题），再读上面列出的权威文件。",
    "2. 先写**可编译**的公共行为测试并实测因目标行为缺失而**红**（编译错误不算 Red），再做最小实现转绿。",
    "",
    EVIDENCE_RULES,
    "",
    "## 票面门禁清单（逐条实跑并留证）",
    lane.gateCmds.length ? lane.gateCmds.map(function (c, i) { return i + 1 + ". " + c.cmd + "（单条 ≤" + c.timeout + "s）"; }).join("\n") : "（票面未给门禁清单 ⇒ 按票面交付段自取并逐条实跑留证）",
    "",
    extra.join("\n"),
    "",
    reportContract(lane),
    "",
    RULES,
  ].filter(function (l) { return l !== ""; });
}

function reviewerTask(lane, round) {
  const cmds = lane.reviewCmds.length
    ? lane.reviewCmds.map(function (r, i) { return i + 1 + ". " + r.cmd + "（单条 ≤" + r.timeout + "s）"; }).join("\n")
    : "（宿主未任命复核命令 ⇒ 自取 ≤3 条**只读定向**命令，禁止重跑全量门禁）";
  return [
    "对 " + lane.ref + " 做**凭证验伪 / 偏离审查 / 意图对齐**（工作目录 " + lane.cwd + "，第 " + round + " 轮）。**只审不改**。",
    "",
    "## 判据（行首声明，载体按此路由）",
    "- 首行必须是 `VERDICT: PASS` 或 `VERDICT: FAIL`；发现**地图与工单互相矛盾**且施工方无法自裁时另起一行 `CONTRADICTION: yes`，否则 `CONTRADICTION: no`。",
    "- 只有**行首声明**生效：散文提及（含否定句）不触发路由；fenced 块内示例声明一律跳过。",
    "- 缺陷项必须写成 `B1 [kebab-case-机制名] 描述`：身份 = id:slug，跨轮同 slug 即 STALLED。",
    "- `VERDICT: PASS` 时不得同时列缺陷项（判词与缺陷项不一致 ⇒ REVIEW_INCOHERENT）。",
    "",
    "## 分工铁律（本载体与票面共同约定）",
    "- 全量门禁由 worker 跑过并留证：**你不重跑 fmt/clippy/test/e2e**，只核凭证与做定向只读复核。",
    "- 你要判的是：证据是否可核（log/rc/t0/t1/cmd.txt 五件套）、粘贴行是否与现场一致、守卫是否真能红在目标机制、口径是否偏离票面、是否越过生产边界。",
    "",
    "## 定向复核命令（逐条实跑）",
    cmds,
    "",
    "## 必查项",
    "E1 证据真实性（能否核、有无事后补写）；E2 粘贴行一致性；E3 时间序与不可伪造性；",
    "E4 变异破坏后逐字节还原（sha256 相等）；E5 反作弊（删断言 / 放宽阈值 / 注释负控 / 手改基线）；",
    "E6 生产路径可执行性（真实命令真跑过吗，产物能回读吗）；E7 意图对齐与 scope（是否只做票面）；E8 尺寸与拆分纪律。",
    "",
    "## 输出",
    reportContract(lane),
  ].join("\n");
}

function oracleTask(lane, round, decl, reviewText) {
  return [
    "你是 " + lane.ref + " 的**矛盾裁判（oracle）**（第 " + round + " 轮）。lane worktree = " + lane.cwd + "。",
    "",
    "## 为什么拉你",
    "审查方声明了行首 `CONTRADICTION: yes`：地图与工单/规格互相矛盾，写者与审查者都无法自裁。",
    "矛盾声明原文：" + decl.contradictionLine,
    "",
    "## 审查报告（文件指针）",
    reportPathFor(lane, "review", round),
    "",
    "## 你必须给出的裁决格式",
    "报告里必须有一行行首声明 `RULING: <一句话裁决>`；若矛盾不可调和必须停下，写 `RULING: STOP`。",
    "裁决会被**逐字**放进下一轮写者 payload —— 只写可执行的那一句，不要留条件句。",
    "不写 `RULING:` 行 ⇒ 载体按 ORACLE_UNPARSED 收场（不凭空制造权威）。",
    "",
    "## 审查报告正文（逐字复制，不得转述）",
    String(reviewText === null || reviewText === undefined ? "" : reviewText),
    "",
    reportContract(lane),
  ].join("\n");
}

function repairTask(lane, round, pointer, facts, rulingText) {
  return [
    "你是 " + lane.ref + " 的修复执行者（第 " + round + " 轮）。工作目录=" + lane.cwd + "（单写者）。",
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

// ---- args 归一 ------------------------------------------------------------------------
const CMD_TIMEOUT_MAX = 1800;
function normalizeCmds(v, fieldName) {
  if (v === null || v === undefined) return { list: [] };
  if (!Array.isArray(v)) return { error: fieldName + " 必须是数组（字符串或 { cmd, timeout }）" };
  const list = [];
  for (let i = 0; i < v.length; i++) {
    const it = v[i];
    let cmd = typeof it === "string" ? it : it && typeof it === "object" && it.cmd !== undefined ? String(it.cmd) : "";
    let sec = it && typeof it === "object" && Number(it.timeout) >= 1 ? Number(it.timeout) : CMD_TIMEOUT_MAX;
    cmd = cmd.trim();
    if (!cmd) return { error: fieldName + "[" + i + "] 缺 cmd（禁空串）" };
    list.push({ cmd: cmd, timeout: Math.min(Math.floor(sec), CMD_TIMEOUT_MAX) });
  }
  return { list: list };
}

const LANES = [];
for (let i = 0; i < lanesIn.length; i++) {
  const l = lanesIn[i];
  if (!l || !l.ref) return { ok: false, stage: "validate", error: "args.lanes[" + i + "].ref 必填" };
  if (!l.cwd) return { ok: false, stage: "validate", error: "args.lanes[" + i + "].cwd 必填（独立 worktree）" };
  const cwd = String(l.cwd);
  if (cwd === repo) return { ok: false, stage: "validate", error: "lane.cwd 不得等于主树（新票必须独立 worktree）" };
  const gates = normalizeCmds(l.gateCmds, "gateCmds");
  if (gates.error) return { ok: false, stage: "validate", error: l.ref + " " + gates.error };
  const reviews = normalizeCmds(l.reviewCmds, "reviewCmds");
  if (reviews.error) return { ok: false, stage: "validate", error: l.ref + " " + reviews.error };
  LANES.push({
    key: l.key ? String(l.key) : "L" + (i + 1),
    ref: String(l.ref),
    cwd: cwd,
    gateCmds: gates.list,
    reviewCmds: reviews.list,
    authorityPaths: Array.isArray(l.authorityPaths) ? l.authorityPaths.map(String) : [],
    briefLines: Array.isArray(l.briefLines) ? l.briefLines.map(String) : l.briefLines ? [String(l.briefLines)] : [],
  });
}

if (planOnly) {
  return {
    ok: true,
    planOnly: true,
    runTag: runTag,
    evidenceRoot: evidenceRoot,
    division: "worker=施工+全量门禁唯一执行者+留证；reviewer=凭证验伪/偏离/意图对齐（不重跑门禁）；oracle=地图矛盾裁判",
    lanes: LANES.map(function (l) {
      return {
        key: l.key,
        ref: l.ref,
        cwd: l.cwd,
        gateCmds: l.gateCmds.length,
        reviewCmds: l.reviewCmds.length,
        briefLines: l.briefLines.length,
        reports: { work: reportPathFor(l, "work", 0), review: reportPathFor(l, "review", 0) },
      };
    }),
  };
}

// ---- 循环（L2 / L7 / L9） --------------------------------------------------------------
function laneState(lane) {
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
    oracleRuling: "",
    rejection: "",
    legacyIdentity: false,
    workerRunId: "",
    history: [],
  };
}
function hist(stage, round, rec) {
  return {
    stage: stage,
    round: round,
    key: stage + "-" + round,
    dispatchKey: rec.dispatchKey || "",
    ok: rec.ok,
    status: "",
    verdict: "",
    contradiction: "",
    signature: "",
    reportPath: "",
    resume: "",
  };
}
function decide(lane, out, round, sig, prevSig, ruling) {
  // 判定顺序（L2）：STALLED 先于 CAPPED。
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
  const resumeId = out.workerRunId;
  out.rounds = nextRound;
  const pointer = reportPathFor(lane, "review", round);
  const task = repairTask(lane, nextRound, pointer, { verdict: out.verdict, contradiction: out.lastContradiction || "", signature: sig }, ruling || "");
  return launch(lane, "fix", nextRound, task, resumeId).then(function (f) {
    const h = hist("fix", nextRound, f);
    h.reportPath = reportPathFor(lane, "fix", nextRound);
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
  return launch(lane, "oracle", round, oracleTask(lane, round, decl, reviewText), "").then(function (o) {
    const h = hist("oracle", round, o);
    h.reportPath = reportPathFor(lane, "oracle", round);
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
    out.oracleRuling = od.ruling;
    if (od.ruling === "STOP") {
      h.status = STATUS.ORACLE_STOPPED;
      out.status = STATUS.ORACLE_STOPPED;
      out.rejection = "oracle-stopped";
      return { stopped: true };
    }
    return { stopped: false, ruling: String(o.output) };
  });
}
function reviewStep(lane, out, round, prevSig, ruling) {
  const path = reportPathFor(lane, "review", round);
  return launch(lane, "review", round, reviewerTask(lane, round), "").then(function (r) {
    const h = hist("review", round, r);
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
    out.verdict = decl.verdict || "UNKNOWN";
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
    // 判词与缺陷项一致性：PASS 只有在「没有阻断项」时才成立。
    // 报告若显式声明 `BLOCKERS: 0`，其 N/P 前缀子项只是观察，不得推翻 PASS（LivingMemory#167 r1 真机误判）。
    const declared = decl.blockers;
    const blocking = findings.length > 0 && (declared === null || declared > 0);
    // FAIL 的「声明数 ≠ 可解析缺陷项数」不是硬停理由：那是一份**可修**的判词，
    // 只是评审用了别的编号（P1/N1）或写在表格里。硬停会让循环失去修复轮
    // （LivingMemory#172 r0 真机：blockers_count: 1 + `P1 [...]` ⇒ 旧逻辑直接 INCOHERENT）。
    // 处理：记 countMismatch，并让声明数参与签名，避免「解析不到就永不熔断」。
    const countMismatch = decl.verdict === "FAIL" && declared !== null && declared !== findings.length;
    if (countMismatch) h.countMismatch = declared + "!=" + findings.length;
    const sig = signatureOf(findings) || (countMismatch ? "declared:" + String(declared) : "");
    h.signature = sig;
    if (findings.some(function (f) { return f.legacyIdentity; })) out.legacyIdentity = true;
    if (decl.verdict === "PASS") {
      if (blocking) {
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
  const out = laneState(lane);
  return launch(lane, "work", 0, workerTask(lane), "").then(function (w) {
    const h = hist("work", 0, w);
    h.reportPath = reportPathFor(lane, "work", 0);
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
  if (!r.ok) break; // L9 串行硬屏障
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
      oracleRuling: r.oracleRuling,
      rejection: r.rejection,
      legacyIdentity: r.legacyIdentity,
      history: r.history,
    };
  }),
};
