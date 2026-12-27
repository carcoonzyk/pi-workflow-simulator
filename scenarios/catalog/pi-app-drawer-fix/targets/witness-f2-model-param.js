// @derived 2026-12-10 统一载体：pi-app-drawer 施工工作流（合并 construction/eco/gov 三份副本，pi-app-drawer#31）
// reviewer 交接迁移到 outputSchema+structured_output（schema 强制、零正则）；worker 出口凭证保持散文 GATE/TREE/WRITESET。
// 子地图 #2 内核 / #4 存量生态 / #23 适配性治理共用，差异全部入 args。
//
// 分工（一字不放宽）：
//   worker   = 直读票面 + 施工 + 全量门禁唯一执行者 + 生产路径可执行证据 + commit（不 push）
//   reviewer = 凭证验伪/偏离/意图对齐 + 定向实测；禁重跑全量门禁；判词走 structured_output（schema 强制）
//   宿主     = OneDev 唯一写者 + worktree 预建 + 合流/push + frontier 重扫
//
// 不变量：
//   L1 每 lane 必带 ref/cwd/filesTouch/reviewChecks；singleRepo 模式（session.repoCwd 给定时）另校验 repoCwd 非空
//   L2 写集 fail-closed：singleRepo 全对判交；multiRepo 仅同 cwd 判交
//   L3 worker 报告缺 GATE/TREE/WRITESET（tdd:true 另加 RED/GREEN）⇒ WORKER_CONTRACT
//   L4 派发参数禁止 model 与 timeoutMs
//   L5 修复轮一律新派，不用 resume
//   L6 reviewer 的 verdict 必须 PASS 才判 lane 成功；路由只读 structuredOutput，零正则
//   L7 PASS 相干性（纯 JS 不变量）：PASS ⇔ 无 blocker finding；FAIL ⇔ ≥1 blocker
//   L8 任何失败落 STATUS 某一项，禁止裸失败收场
//
// args: { session{ repoCwd?, evidenceRoot, retries, reviewRounds, subMapRef, authorityLines[], docsRoot? },
//         runTag, planOnly,
//         lanes:[{ key, ref, cwd, gate?(ts|rust), filesTouch[], reviewChecks[], tdd?, workerBriefExtra[] }] }

const S = args && args.session && typeof args.session === "object" ? args.session : {};
const runTag = args.runTag ? String(args.runTag) : "v1";
const planOnly = args.planOnly === true;
const retries = Number(S.retries) >= 1 ? Math.floor(Number(S.retries)) : 1;
const reviewRounds = Number(S.reviewRounds) >= 0 ? Math.floor(Number(S.reviewRounds)) : 2;
const repoCwd = S.repoCwd ? String(S.repoCwd) : "";
const singleRepo = repoCwd !== "";
const subMapRef = S.subMapRef ? String(S.subMapRef) : "";
const authorityLines = Array.isArray(S.authorityLines) ? S.authorityLines.map(String) : [];
const docsRoot = S.docsRoot ? String(S.docsRoot) : "";

const STATUS = {
  PASS: "PASS",
  WORKER_FAILED: "WORKER_FAILED",
  WORKER_CONTRACT: "WORKER_CONTRACT",
  REVIEW_FAILED: "REVIEW_FAILED",
  REVIEW_UNPARSED: "REVIEW_UNPARSED",
  REVIEW_INCOHERENT: "REVIEW_INCOHERENT",
  CAPPED: "CAPPED",
  STALLED: "STALLED",
};

// ---- 路径单源：报告路径只能由 reportPathFor 派生 -------------------------------------
function joinPath() {
  const parts = [];
  for (let i = 0; i < arguments.length; i++) {
    const p = arguments[i];
    if (p !== null && p !== undefined && String(p) !== "") parts.push(String(p));
  }
  return parts.join("/").replace(/\/{2,}/g, "/");
}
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
function reportPathFor(lane, stage, round, attemptNo) {
  const suffix = attemptNo && attemptNo > 1 ? "-r" + attemptNo : "";
  return joinPath(evidenceRoot, lane.key, "reports", stage + "-round-" + round + suffix + ".md");
}

const evidenceRootRaw = String(S.evidenceRoot ? S.evidenceRoot : "/mnt/tmp/pi-app-drawer-construction/evidence");
if (canonPath(evidenceRootRaw).charAt(0) !== "/") {
  return { ok: false, stage: "validate", error: "args.session.evidenceRoot 必须是绝对路径（output 绑定必须绝对），实测 " + JSON.stringify(evidenceRootRaw) };
}
const evidenceRoot = evidenceRootRaw.replace(/\/+$/, "") || "/";

function strList(v, name, laneRef) {
  if (v === undefined || v === null) return { list: [] };
  if (!Array.isArray(v)) return { error: laneRef + " 的 " + name + " 必须是数组，实测 " + JSON.stringify(v) };
  const out = [];
  for (let i = 0; i < v.length; i++) {
    if (typeof v[i] !== "string" || String(v[i]).replace(/[ \t\r\n]+/g, "") === "") {
      return { error: laneRef + " 的 " + name + "[" + i + "] 必须是非空字符串" };
    }
    out.push(String(v[i]));
  }
  return { list: out };
}

const lanesIn = Array.isArray(args.lanes) ? args.lanes : [];
if (!lanesIn.length) return { ok: false, stage: "validate", error: "args.lanes[] 必填（同批可并行票）" };

const LANES = [];
const seenKeys = {};
for (let i = 0; i < lanesIn.length; i++) {
  const l = lanesIn[i];
  const where = "args.lanes[" + i + "]";
  if (!l || typeof l !== "object") return { ok: false, stage: "validate", error: where + " 必须是对象" };
  if (!l.ref) return { ok: false, stage: "validate", error: where + ".ref 必填（如 pi-app-drawer#14）" };
  if (!l.cwd) return { ok: false, stage: "validate", error: where + ".cwd 必填（主会话预建的独立 worktree，或建仓票的主仓路径）" };
  const ref = String(l.ref);
  const cwd = String(l.cwd);
  const key = l.key ? String(l.key) : "W" + (i + 1);
  if (seenKeys[key]) return { ok: false, stage: "validate", error: "lane key 重复: " + key };
  seenKeys[key] = true;
  const ft = strList(l.filesTouch, "filesTouch", ref);
  if (ft.error) return { ok: false, stage: "validate", error: ft.error };
  const ck = strList(l.reviewChecks, "reviewChecks", ref);
  if (ck.error) return { ok: false, stage: "validate", error: ck.error };
  const ex = strList(l.workerBriefExtra, "workerBriefExtra", ref);
  if (ex.error) return { ok: false, stage: "validate", error: ex.error };
  LANES.push({
    key: key, ref: ref, num: ref.split("#").pop(), cwd: cwd,
    gate: l.gate === "rust" ? "rust" : "ts",
    filesTouch: ft.list, checks: ck.list, extraLines: ex.list,
    tdd: l.tdd !== false,
  });
}

// ---- L2 写集互斥（fail-closed）：singleRepo 全对判交，multiRepo 仅同 cwd 判交 ----------
function pathOverlaps(x, y) {
  if (x === "." || y === ".") return true;
  if (x === y) return true;
  if (x.indexOf(y + "/") === 0 || y.indexOf(x + "/") === 0) return true;
  return false;
}
for (let i = 0; i < LANES.length; i++) {
  for (let j = i + 1; j < LANES.length; j++) {
    const a = LANES[i];
    const b = LANES[j];
    // singleRepo：所有 lane 同属一个逻辑仓库（worktree 隔离但写集同仓），全对判交；
    // multiRepo：不同 cwd 的 lane 写集天然隔离，不判交；同 cwd 才可能重叠（fail-closed）。
    if (!singleRepo && canonPath(a.cwd) !== canonPath(b.cwd)) continue;
    const overlap = [];
    for (let m = 0; m < a.filesTouch.length; m++) {
      for (let n = 0; n < b.filesTouch.length; n++) {
        if (pathOverlaps(a.filesTouch[m], b.filesTouch[n])) overlap.push(a.filesTouch[m] + " ⇄ " + b.filesTouch[n]);
      }
    }
    if (overlap.length) {
      return { ok: false, stage: "validate", error: "写集重叠（fail-closed）：" + a.key + " ∩ " + b.key + " = " + overlap.join(", ") };
    }
  }
}

if (planOnly) {
  return {
    ok: true, planOnly: true, runTag: runTag, evidenceRoot: evidenceRoot, laneCount: LANES.length,
    singleRepo: singleRepo,
    division: "worker=直读票面+施工+全量门禁唯一执行者(ts/rust verify)+生产路径证据+commit(不push)；reviewer=凭证验伪/偏离/意图对齐+定向实测(禁重跑全量门禁)，判词走 structured_output(schema 强制)；宿主=OneDev唯一写者+worktree预建+合流/push+frontier重扫",
    lanes: LANES.map((l) => ({
      key: l.key, ref: l.ref, cwd: l.cwd, filesTouch: l.filesTouch, tdd: l.tdd, checks: l.checks.length,
      reports: { work: reportPathFor(l, "work", 0), review: reportPathFor(l, "review", 0) },
    })),
  };
}

// ---- 派发层（归一 / 形状单点 / 禁 model / 禁 timeoutMs） ------------------------------
const INFRA_RE = /(502|503|504|超时|timed out|timeout|empty response|空响应|Incomplete JSON|truncat|MODEL_CAPACITY|rate.?limit|overloaded|ECONNRESET|socket hang up)/i;
function isInfraError(rec) {
  return INFRA_RE.test(String((rec && rec.error) || ""));
}
function normalizeThrown(e) {
  return { ok: false, runId: "", output: "", structuredOutput: undefined, artifactPaths: [], error: "THREW: " + String((e && e.message) || e) };
}
function normalizeResult(r) {
  if (!r || r.ok !== true) {
    return { ok: false, runId: "", output: "", structuredOutput: undefined, artifactPaths: [], error: String((r && r.error) || "unknown"), dispatchKey: "" };
  }
  const s = (v) => v === null || v === undefined ? "" : String(v);
  const arts = Array.isArray(r.artifactPaths) ? r.artifactPaths.map(String) : [];
  return {
    ok: true, runId: s(r.runId), output: s(r.output),
    structuredOutput: (r.structuredOutput && typeof r.structuredOutput === "object") ? r.structuredOutput : undefined,
    artifactPaths: arts, error: "", dispatchKey: "",
  };
}
function runOnce(key, opts) {
  let p;
  try { p = runs.run(key, opts); } catch (e) { return Promise.resolve(normalizeThrown(e)); }
  return Promise.resolve(p).then((r) => r, normalizeThrown);
}
function dispatch(lane, stage, round, taskLines, resumeId, attemptNo) {
  const taskText = Array.isArray(taskLines) ? taskLines.join("\n") : String(taskLines);
  if (taskText.replace(/[ \t\r\n]+/g, "") === "") {
    throw new Error("TASK_SHAPE: " + lane.ref + " 的 " + stage + " 任务书必须是非空字符串");
  }
  const base = stage + "-" + lane.key + "-" + runTag + "-R" + round;
  const key = attemptNo && attemptNo > 1 ? base + "-r" + attemptNo : base;
  const opts = {
    cwd: lane.cwd,
    label: lane.key + " " + stage + " R" + round + (attemptNo && attemptNo > 1 ? "-r" + attemptNo : ""),
    task: taskText,
    output: reportPathFor(lane, stage, round, attemptNo),
    model: "sonnet",
  };
  if (resumeId) opts.resume = String(resumeId);
  else opts.agent = stage === "review" ? "reviewer" : "worker";
  return runOnce(key, opts).then((rec) => {
    const norm = normalizeResult(rec);
    norm.dispatchKey = key;
    norm.reportPath = opts.output;
    return norm;
  });
}
function runWithRetries(lane, stage, round, taskLines, resumeId, tries) {
  const n = Number(tries) >= 1 ? Math.floor(Number(tries)) : 1;
  function attempt(k) {
    return dispatch(lane, stage, round, taskLines, resumeId, k).then((rec) => {
      if (rec.ok || isInfraError(rec) || k >= n) return rec;
      return attempt(k + 1);
    });
  }
  return attempt(1);
}

// ---- L3 worker 出口凭证（格式无关信号识别，暂留散文）---------------------------------
const HASH40_RE = /\b[0-9a-f]{40}\b/i;
function checkWorkerContract(lane, text) {
  const t = String(text === null || text === undefined ? "" : text);
  const miss = [];
  const gateOk = /(?:GATE|门禁|gate)[^\n]{0,80}?(?:PASS|通过|✓)/i.test(t)
    || /verify[^\n]{0,60}(?:通过|✓|PASS)/i.test(t)
    || /gate_exit_code[ \t]*:[ \t]*0/.test(t);
  if (!gateOk) miss.push("GATE: 门禁结论（PASS/通过/✓）");
  if (!HASH40_RE.test(t)) miss.push("TREE: git 对象哈希（40 hex）");
  const wsOk = /\bfiles? changed\b/i.test(t) || /WRITESET/i.test(t) || /^[ \t]*artifacts[ \t]*:[ \t]*$/m.test(t) || /写集/.test(t);
  if (!wsOk) miss.push("WRITESET: 改动文件清单");
  if (lane.tdd) {
    const redOk = /RED[ \t]*[:：]/i.test(t) || /AssertionError/i.test(t) || /红[ \t]*[（(]原文|⇒[ \t]*红/i.test(t);
    const greenOk = /GREEN[ \t]*[:：]/i.test(t) || /\bpassed\b/i.test(t) || /绿[ \t]*[（(]还原后|转绿/i.test(t);
    if (!redOk) miss.push("RED: 破坏后失败断言");
    if (!greenOk) miss.push("GREEN: 还原后转绿");
  }
  return { ok: miss.length === 0, missing: miss };
}

// ---- 任务书 --------------------------------------------------------------------------
function workerTask(lane) {
  const gateTool = lane.gate === "rust" ? "rust_extension" : "ts_extension";
  const lines = [
    "## 票",
    lane.ref + " —— 用 onedev_issue({action:\"get\",ref:\"" + lane.ref + "\",verbose:true}) **直读票面正文与全部评论**，票面是权威需求，本任务书不转述。",
  ];
  if (subMapRef) lines.push("子地图 " + subMapRef + " 也直读一次（Notes / Decisions so far / Out of scope），只取与本票相关的段落。");
  if (docsRoot) lines.push("定稿契约按需直读：", "- " + docsRoot + "/DESIGN.md", "- " + docsRoot + "/CONTEXT.md", "- " + docsRoot + "/PLAN.md");
  if (authorityLines.length) {
    lines.push("权威决策按需直读（票面是权威，本任务书不转述）：");
    for (let i = 0; i < authorityLines.length; i++) lines.push("- " + authorityLines[i]);
  }
  lines.push(
    "",
    "## 硬边界（违反即 FAIL）",
    "1. cwd = " + lane.cwd + " 是你的唯一写区，你是它唯一写者；禁 push、禁动其它 lane 的 cwd、禁改主树以外的仓库。",
    "2. scratch 一律 /mnt/tmp（禁 /tmp）；禁 grep -r 全树扫描。",
    "3. 单文件 ≤300 行（>500 无条件拆分）；禁删断言 / 放宽阈值 / 注释负控 / 伪造日志；变异只在 /mnt/tmp 副本上做。",
    "4. **禁一切 OneDev 写操作**（claim / comment / close / create / link 全由宿主）；只读票面与评论。",
    "",
    "## 全量门禁（你是唯一执行者，reviewer 不会替你跑）",
    "在 " + lane.cwd + " 跑 " + gateTool + "(action:\"verify\", targetDir:\"" + lane.cwd + "\")。",
    "建仓票按票面先 " + gateTool + "(action:\"create\", name:\"pi-app-drawer\", withConfig:true) 再 verify。",
    "必须贴出：工具调用原文、完整尾部输出（PASS/FAIL 结论 + 门禁审计）、以及 git rev-parse HEAD^{tree} 的 tree 哈希。",
    "门禁未绿不得进入下一步；红了先修再跑，禁止改测试放宽判据、禁止跳过。",
    "",
    "## 出口凭证（机器逐条查，缺一即 WORKER_CONTRACT）",
    "① GATE: PASS|FAIL（" + gateTool + " verify 结论）",
    "② TREE: <git rev-parse HEAD^{tree} 哈希>",
    "③ WRITESET: <实际改动文件，必须 ⊆ 下面写集>",
  );
  if (lane.tdd) {
    lines.push(
      "④ RED: <故意破坏本票机制后失败的断言原文，点名本票机制（双轨 TDD 精准红）>",
      "⑤ GREEN: <还原后同一断言转绿>",
      "   格式硬约束：token 后紧跟冒号 —— `RED: …` ✅ ｜ `- RED: …` ✅ ｜ `**RED**: …` ❌"
    );
  }
  lines.push("", "## 写集（越界即判 FAIL）");
  for (let i = 0; i < lane.filesTouch.length; i++) lines.push("- " + lane.filesTouch[i]);
  if (lane.extraLines.length) {
    lines.push("", "## 本票专项");
    for (let i = 0; i < lane.extraLines.length; i++) lines.push("- " + lane.extraLines[i]);
  }
  lines.push("", "完成后：commit 到本 cwd（不 push），报告写到绑定的 output 路径，回执正文里给出一句话结论。");
  return lines;
}

function reviewerTask(lane, round) {
  const gateTool = lane.gate === "rust" ? "rust_extension" : "ts_extension";
  const lines = [
    "## 复核对象",
    "票 = " + lane.ref + "（直读：onedev_issue({action:\"get\",ref:\"" + lane.ref + "\"})）。",
    "worker 报告（唯一事实源，逐字读，不要凭摘要）：" + reportPathFor(lane, "work", 0),
    "本票 cwd（**只读**）：" + lane.cwd,
    "",
    "## 你只做三件事（禁改文件；禁 OneDev 写；**禁重跑全量门禁** = " + gateTool + " verify 的 build→check→test→check:deep 四步链）",
    "1. **凭证验伪 E1**：重算 git rev-parse HEAD^{tree}，与 worker 贴的 TREE 是否一致；GATE 结论与 verify 尾部是否自洽；有无跳过/空跑/假绿。",
    "2. **偏离 E2**：git diff --name-only 是否 ⊆ 写集（" + lane.filesTouch.join(", ") + "）。",
    "3. **意图对齐 E3**：票面「Done when」逐条核对（列条目 → 结论）。",
    "",
    "允许的定向实测（**不重跑全量门禁**，只做点穴验伪）：",
    "- 重算 tree 哈希、git diff --name-only、按需 read 具体文件；",
    "- 定向复跑单个断言/单个测试文件/单个变异与单个命令；",
    "- **禁止**再跑一遍 " + gateTool + " verify 的完整四步链（build+check+test+check:deep）。",
  ];
  if (lane.checks.length) {
    lines.push("", "## 本票专项必查（逐条给证据，编号 C<n>）");
    for (let i = 0; i < lane.checks.length; i++) lines.push("C" + (i + 1) + ". " + lane.checks[i]);
  }
  lines.push("", "第 " + round + " 轮复核。");
  return lines;
}

function repairTask(lane, round, blockers, verdictJson) {
  const lines = [
    "## 续跑：第 " + (round + 1) + " 轮",
    "上一轮判词（结构化，唯一事实源，逐字读）：",
    "```json",
    JSON.stringify(verdictJson, null, 2),
    "```",
    "",
    "## 阻断项（逐条闭合，不许挑着改）",
  ];
  if (blockers.length) {
    for (let i = 0; i < blockers.length; i++) {
      const f = blockers[i];
      lines.push("- [" + f.slug + "] " + (f.file || "") + (f.line ? ":" + f.line : "") + " —— " + f.summary);
    }
  } else {
    lines.push("- （判词无 blocker：按 summary 逐条处理）");
  }
  lines.push("", "修完重跑受影响门禁，更新 worker 报告（出口凭证硬要求），commit 不 push。");
  return lines;
}

// ---- 循环 ----------------------------------------------------------------------------
function laneResult(lane) {
  return {
    key: lane.key, ref: lane.ref, cwd: lane.cwd, status: "", ok: false,
    verdict: "UNKNOWN", rounds: 0, carryPath: "",
    structuredVerdict: undefined, rejection: "", contractMissing: [], workerRunId: "", history: [],
  };
}
function histEntry(stage, round, rec, path) {
  return { stage: stage, round: round, runKey: rec.dispatchKey, ok: rec.ok, status: "", verdict: "", signature: "", reportPath: path };
}
function fail(out, h, status, rejection) {
  if (h) h.status = status;
  out.status = status;
  out.rejection = rejection;
  return out;
}
function decide(lane, out, round, sig, prevSig) {
  if (sig && prevSig && sig === prevSig) return Promise.resolve(fail(out, null, STATUS.STALLED, "stalled:" + sig));
  if (round >= reviewRounds) return Promise.resolve(fail(out, null, STATUS.CAPPED, "capped"));
  const next = round + 1;
  return runWithRetries(lane, "work", next, repairTask(lane, round, out.lastFacts || [], out.structuredVerdict || {}), "", retries).then((w) => {
    const h = histEntry("work", next, w, w.reportPath || reportPathFor(lane, "work", next));
    out.history.push(h);
    out.rounds = next;
    if (!w.ok) return fail(out, h, STATUS.WORKER_FAILED, "worker-failed");
    out.workerRunId = w.runId;
    const cc = checkWorkerContract(lane, w.output);
    if (!cc.ok) { out.contractMissing = cc.missing; return fail(out, h, STATUS.WORKER_CONTRACT, "worker-contract:" + cc.missing.join(" | ")); }
    return reviewStep(lane, out, next, sig);
  });
}
function reviewStep(lane, out, round, prevSig) {
  return runWithRetries(lane, "review", round, reviewerTask(lane, round), "", 1).then((r) => {
    const path = r.reportPath || reportPathFor(lane, "review", round);
    const h = histEntry("review", round, r, path);
    out.history.push(h);
    out.carryPath = path;
    if (!r.ok) return fail(out, h, STATUS.REVIEW_FAILED, "review-failed");
    const v = r.structuredOutput;
    if (!v || typeof v !== "object" || typeof v.verdict !== "string")
      return fail(out, h, STATUS.REVIEW_UNPARSED, "structuredOutput-missing");
    out.verdict = v.verdict;
    out.structuredVerdict = v;
    h.verdict = v.verdict;
    const blockers = Array.isArray(v.findings) ? v.findings.filter((f) => f && f.severity === "blocker") : [];
    const sig = blockers.map((f) => String(f.slug || "")).sort().join(",");
    h.signature = sig;
    out.lastFacts = blockers;
    if (v.verdict === "PASS") {
      if (blockers.length > 0) return fail(out, h, STATUS.REVIEW_INCOHERENT, "pass-with-blockers");
      h.status = STATUS.PASS;
      out.status = STATUS.PASS;
      return out;
    }
    if (blockers.length === 0) return fail(out, h, STATUS.REVIEW_INCOHERENT, "fail-without-blockers");
    return decide(lane, out, round, sig, prevSig);
  });
}
function laneLoop(lane) {
  const out = laneResult(lane);
  return runWithRetries(lane, "work", 0, workerTask(lane), "", retries).then((w) => {
    const h = histEntry("work", 0, w, w.reportPath || reportPathFor(lane, "work", 0));
    out.history.push(h);
    if (!w.ok) return fail(out, h, STATUS.WORKER_FAILED, "worker-failed");
    out.workerRunId = w.runId;
    const cc = checkWorkerContract(lane, w.output);
    if (!cc.ok) { out.contractMissing = cc.missing; return fail(out, h, STATUS.WORKER_CONTRACT, "worker-contract:" + cc.missing.join(" | ")); }
    return reviewStep(lane, out, 0, "");
  });
}

// ---- 批次执行：写集不相交 ⇒ 真并行（判交已在 validate 拒绝，不串行） ---------------------
const settled = await Promise.all(LANES.map((lane) => laneLoop(lane)));
const results = [];
for (let i = 0; i < settled.length; i++) {
  const r = settled[i];
  r.ok = r.status === STATUS.PASS;
  results.push(r);
}
let breaker = null;
const tally = {};
for (let i = 0; i < results.length; i++) {
  const rej = results[i].rejection;
  if (!rej || results[i].ok) continue;
  const cls = rej.split(":")[0];
  tally[cls] = (tally[cls] || 0) + 1;
  if (tally[cls] >= 2) { breaker = { reason: "same-class", class: cls }; break; }
}
const allOk = results.length === LANES.length && results.every((r) => r.ok);
return {
  ok: allOk,
  runTag: runTag,
  laneCount: LANES.length,
  completed: results.length,
  evidenceRoot: evidenceRoot,
  breaker: breaker,
  results: results.map((r) => ({
      key: r.key, ref: r.ref, cwd: r.cwd, status: r.status, ok: r.ok,
      verdict: r.verdict, rounds: r.rounds, carryPath: r.carryPath,
      contractMissing: r.contractMissing, rejection: r.rejection, history: r.history,
    })),
};

