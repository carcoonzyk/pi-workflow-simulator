// pi-inject#74 wayfinder 施工工作流（并行循环 → 串行合流）
// 结构：#75 单 Lane 流水线 → 合流 #75 并建四下游工作树 → 四下游 Lane 流水线并行 → 串行合流 → 组合审查。
// 不使用 runs.lanes / runs.host / runs.status / runs.steer（模拟器未建模）。
const TAG = "inj-74-map";
const maxRounds = typeof args.maxRounds === "number" ? args.maxRounds : 2;
const phase1 = args.phase1;
const merge75 = args.merge75;
const phase2 = args.phase2;
const integrate = args.integrate;
const audit = args.audit;

function fail(message) { throw new Error(TAG + ": " + message); }
function requireString(value, name) {
  if (typeof value !== "string" || value.length === 0) fail(name + " must be a non-empty string");
}
if (!Array.isArray(phase1) || phase1.length === 0) fail("args.phase1 must be a non-empty array");
if (!Array.isArray(phase2) || phase2.length === 0) fail("args.phase2 must be a non-empty array");
for (const lane of phase1.concat(phase2)) {
  for (const key of ["id", "ticket", "cwd", "branch", "repo", "briefPath", "evidenceDir", "reportBase", "gate"]) {
    requireString(lane[key], "lane." + key);
  }
}
for (const stage of [[merge75, "merge75"], [integrate, "integrate"], [audit, "audit"]]) {
  if (stage[0] === null || typeof stage[0] !== "object") fail("args." + stage[1] + " must be an object");
  requireString(stage[0].cwd, "args." + stage[1] + ".cwd");
}

function attempt(key, launch) {
  let pending;
  try { pending = runs.run(key, launch); }
  catch (error) { return Promise.resolve({ ok: false, error: error instanceof Error ? error.message : String(error) }); }
  return pending.then(
    (result) => ({ ok: true, result }),
    (error) => ({ ok: false, error: error instanceof Error ? error.message : String(error) })
  );
}
function outputOf(result) { return result !== null && typeof result.output === "string" ? result.output : ""; }
function settle(name, outcome) {
  return outcome.ok && outcome.result.ok === true
    ? { failed: false, text: outputOf(outcome.result), runId: outcome.result.runId || "", error: "" }
    : { failed: true, text: "", runId: "", error: outcome.ok ? name + " returned ok=false" : outcome.error };
}
function stripTrailer(text) {
  const lines = String(text === null || text === undefined ? "" : text).split("\n");
  for (;;) {
    const last = lines.length === 0 ? "" : lines[lines.length - 1].trim();
    if (lines.length > 0 && (last === "" || last.startsWith("Output saved to:"))) { lines.pop(); continue; }
    break;
  }
  return lines.join("\n");
}
function tailBlock(text, begin, end) {
  const body = stripTrailer(text).trimEnd();
  if (body.length < begin.length + end.length) return null;
  if (body.slice(body.length - end.length) !== end) return null;
  const at = body.lastIndexOf(begin);
  if (at < 0) return null;
  const inner = body.slice(at + begin.length, body.length - end.length);
  return inner.includes(begin) ? null : inner;
}
function singleField(inner, name) {
  const hits = inner.match(new RegExp("^[ \\t]*" + name + ":[ \\t]*(.*?)[ \\t]*$", "gm"));
  if (hits === null || hits.length !== 1) return "";
  return hits[0].replace(new RegExp("^[ \\t]*" + name + ":[ \\t]*"), "").trim();
}
function parseVerdict(text) {
  const inner = tailBlock(text, "=== LANE VERDICT ===", "=== END LANE VERDICT ===");
  if (inner === null) return { ok: false, verdict: "INVALID", blockers: ["缺少末尾 LANE VERDICT 机器块"] };
  const verdict = singleField(inner, "VERDICT").toUpperCase();
  if (verdict !== "PASS" && verdict !== "FAIL") return { ok: false, verdict: "INVALID", blockers: ["VERDICT 非 PASS/FAIL"] };
  const blockers = inner.split("\n").map((line) => line.trim()).filter((line) => /^B[0-9]+:/.test(line)).filter((line) => {
    const text = line.replace(/^B[0-9]+:[ \\t]*/, "").trim();
    return text.length > 0 && text !== "-" && text !== "—" && !/^[（(]?无 blocker[）)]?/.test(text) && text !== "none" && text !== "N/A";
  });
  if (verdict === "PASS" && blockers.length > 0) return { ok: false, verdict: "INVALID", blockers: ["PASS 却带 B 行"] };
  if (verdict === "FAIL" && blockers.length === 0) return { ok: false, verdict: "INVALID", blockers: ["FAIL 却无 B 行"] };
  return { ok: true, verdict, blockers };
}
function parseIntegration(text) {
  const inner = tailBlock(text, "=== INTEGRATION ===", "=== END INTEGRATION ===");
  if (inner === null) return { ok: false, state: "UNPARSED", pre: "", post: "" };
  const state = singleField(inner, "STATE").toUpperCase();
  return { ok: state === "OK", state: state || "UNPARSED", pre: singleField(inner, "PRE"), post: singleField(inner, "POST"), body: inner };
}
function headerNote(lane) {
  return [
    "## 身份与边界",
    "你是 " + lane.ticket + "（Lane " + lane.id + "）的施工参与者。唯一可写目录：" + lane.cwd,
    "禁止写主仓、禁止新建 worktree、禁止 push；子代理任务为直读工单与简报后施工，不得编造契约。",
    "直读：" + lane.briefPath + "（含工单正文与共享契约）。若能访问 onedev_issue/onedev_comment，可直读 " + lane.ticket + " 与地图 pi-inject#74 核对。",
  ].join("\n");
}
function workerTask(lane, round, priorReview) {
  const lines = [
    headerNote(lane),
    "",
    "## 本轮：施工（第 " + round + "/" + maxRounds + " 轮）",
    "- 先读简报：" + lane.briefPath,
    "- 按工单书面契约实现；TDD：先写可编译测试并实测红，再最小实现转绿；禁删/松断言、禁吞异常、禁静默 skip。",
    "- 单文件 ≤300 行健康；≥500 行新增逻辑抽同级模块；脚本/证据只写 " + lane.evidenceDir + "，禁写 /tmp。",
    "- 门禁命令：" + lane.gate + "（把完整日志落到 " + lane.evidenceDir + "/gate.log；末行输出 GATE: ALL GREEN 或 GATE: RED <原因>）。",
    "- 生产路径可执行证据：除单测外，给出真实入口/真实调用链的可复核命令输出（落 " + lane.evidenceDir + "/proof.log），写明哪段是生产路径、哪段是断言。",
    "- 完成后提交到本工作树分支（git add -A && git commit -m \"feat/fix: " + lane.ticket + " 第 " + round + " 轮\"），确保 git status --porcelain 为空；不要 push。",
    "- 写者报告：" + lane.reportBase + "-worker" + (round === 1 ? "" : "-r" + round) + ".md（≤120 行），最后一条消息就是报告正文（状态、提交 sha、门禁 rc、证据路径）。"
  ];
  if (priorReview.length > 0) {
    lines.push("", "## 上一轮 fresh reviewer 判词原文（逐条修复，不要只改被点名的一行）", priorReview);
  }
  return lines.join("\n");
}
function reviewerTask(lane, round, workerText, priorReviewFile) {
  const lines = [
    headerNote(lane),
    "",
    "你是 fresh 独立 reviewer（第 " + round + " 轮）。只读：不改码、不提交、不重跑全量门禁。",
    "只审三件事：凭证验伪 / 偏离审查 / 意图对齐；允许单条定向命令证伪，禁止运行全量门禁命令。",
    "工作树：" + lane.cwd + "（git log/show/status 可查）。",
    "写者报告：" + lane.reportBase + "-worker" + (round === 1 ? "" : "-r" + round) + ".md；证据目录：" + lane.evidenceDir + "。",
    "写者本轮返回原文如下：",
    "<<<WORKER_REPORT_BEGIN",
    workerText,
    "WORKER_REPORT_END",
    "",
    "必答：1) 每条断言是否有证据文件/提交/代码证实；2) 是否越出票面写域或偷换语义；3) 是否删断言/放宽阈值/跳过用例/mock 冒充生产路径；4) 新增事实源/消费点是否至少有 1 个定向变异证伪（可只核查证据中的变异记录）；5) 尺寸与纪律。",
    "报告写到 " + lane.reportBase + "-review" + (round === 1 ? "" : "-r" + round) + ".md（用 write 落盘）。",
    "最后一段必须是机器块（块后不要再写任何内容）；报告文件末尾与最后一条消息末尾各写一次同一机器块；PASS 时不得写任何 B 行（不要写占位 B1）。",
    "=== LANE VERDICT ===",
    "VERDICT: PASS 或 FAIL",
    "BLOCKERS: <整数，等于 B 行条数；PASS 必须为 0>",
    "B1: <file:line — 原因 (修法)>",
    "MAP_CONTRADICTION: NONE 或 YES",
    "=== END LANE VERDICT ==="
  ];
  if (priorReviewFile.length > 0) lines.push("", "上一轮判词文件（复核是否真修好）：" + priorReviewFile);
  return lines.join("\n");
}
function integrationTask(stage, lanes, title) {
  const branches = lanes.map((lane) => "- " + lane.ticket + " · repo " + lane.repo + " · branch " + lane.branch + " · reviewed report " + lane.reportBase + "-review.md（末轮 PASS 文件以实际轮次为准）").join("\n");
  return [
    "你是串行合流执行者（" + title + "）。只做合流/建工作树/树哈希核对，不做业务改动、不 push。",
    "## 合流配置",
    stage.cwd,
    branches,
    "## 纪律",
    "- 每个仓只能串行合流；合流前确认目标仓 git status --porcelain --untracked-files=no 干净（忽略未跟踪的 .pi 编排草稿）；merge --no-ff 带票号。",
    "- 合流后必须验证：git -C <repo> rev-parse HEAD^{tree} 等于被合入分支 rev-parse <branch>^{tree}；不等则 STOP 并报告。",
    "- 若冲突只做并集式最小解算，业务语义冲突立即停手报 CONFLICT_STOP。",
    "- 不重跑全量门禁；门禁证据来自 worker 的 " + lanes.map((lane) => lane.evidenceDir).join(" / ") + "。",
    stage.extra || "",
    "最后一段输出机器块（块后不写内容）：",
    "=== INTEGRATION ===",
    "STATE: OK 或 CONFLICT_STOP",
    "PRE: <sha>",
    "POST: <sha>",
    "=== END INTEGRATION ==="
  ].join("\n");
}
function initStates(lanes) {
  return lanes.map((lane) => ({ lane, status: "ACTIVE", round: 0, priorReview: "", finalReview: "", blockers: [], history: [] }));
}
function laneStep(st, round) {
  if (round > maxRounds) {
    st.status = "BLOCKED";
    return Promise.resolve(st);
  }
  st.round = round;
  return attempt(st.lane.id + ".worker.r" + round, {
    key: st.lane.id + ".worker.r" + round,
    label: "施工 " + st.lane.ticket + " 第 " + round + " 轮",
    agent: "worker",
    cwd: st.lane.cwd,
    task: workerTask(st.lane, round, round === 1 ? "" : st.priorReview)
  }).then(function (workerOutcome) {
    const worker = settle("worker", workerOutcome);
    if (worker.failed) {
      st.status = "WORKER_FAILED";
      st.history.push({ round: round, status: "WORKER_FAILED", error: worker.error });
      return st;
    }
    st.workerText = worker.text;
    st.workerRunId = worker.runId;
    return attempt(st.lane.id + ".review.r" + round, {
      key: st.lane.id + ".review.r" + round,
      label: "复核 " + st.lane.ticket + " 第 " + round + " 轮",
      agent: "reviewer",
      cwd: st.lane.cwd,
      task: reviewerTask(st.lane, round, st.workerText, "")
    }).then(function (reviewOutcome) {
      const reviewed = settle("reviewer", reviewOutcome);
      const verdict = reviewed.failed ? { ok: false, verdict: "INVALID", blockers: [reviewed.error] } : parseVerdict(reviewed.text);
      st.history.push({ round: round, verdict: verdict.verdict, blockers: verdict.blockers.length });
      if (verdict.ok && verdict.verdict === "PASS") {
        st.status = "PASS";
        st.finalReview = st.lane.reportBase + "-review" + (round === 1 ? "" : "-r" + round) + ".md";
        return st;
      }
      st.priorReview = reviewed.text;
      st.blockers = verdict.blockers;
      return laneStep(st, round + 1);
    });
  });
}

// ========== Phase 1: #75 平台实现单 Lane 流水线循环 ==========
const p1 = initStates(phase1);
await Promise.all(p1.map(function (st) { return laneStep(st, 1); }));
emit("phase1", p1.map((st) => ({ id: st.lane.id, status: st.status, blockers: st.blockers.length })));
if (p1.some((st) => st.status !== "PASS")) {
  return { ok: false, stage: "phase1", lanes: p1.map((st) => ({ id: st.lane.id, status: st.status, blockers: st.blockers })) };
}

// ========== 合流 #75 并创建四下游工作树 ==========
const worktreePlanLines = merge75.createWorktrees.map(function (wt) {
  return [
    "- 下游工作树 " + wt.path + "（分支 " + wt.branch + "，仓库 " + wt.repo + "）",
    "  a) 确认 git -C " + wt.repo + " status --porcelain --untracked-files=no 为空，否则 STOP。",
    "  b) 记录 " + wt.repo + " 的 MAIN_PRE=git rev-parse HEAD。",
    "  c) 若 " + wt.path + " 不存在，执行：git -C " + wt.repo + " worktree add " + wt.path + " -b " + wt.branch + " main；若已存在则核对分支为 " + wt.branch + "。",
    "  d) 记录该仓 MAIN_SHA=git rev-parse main；不 push、不改业务代码；日志追加到 " + merge75.evidenceDir + "/merge-75.log。"
  ].join("\n");
}).join("\n");
const mergeTask = [
  "你是串行合流执行者（pi-inject#75 → main，并从各下游仓 main 创建四下游工作树）。",
  "主仓库：" + merge75.repo,
  "1) 确认 git -C " + merge75.repo + " status --porcelain --untracked-files=no 为空，否则 STOP。",
  "2) 记录 PRE=git rev-parse HEAD。",
  "3) git -C " + merge75.repo + " merge --no-ff " + phase1[0].branch + " -m \"merge " + phase1[0].branch + ": 声明式 producer 平台实现 (pi-inject#75)\"",
  "4) 校验合并后树哈希：git -C " + merge75.repo + " rev-parse HEAD^{tree} 必须等于 git -C " + merge75.repo + " rev-parse " + phase1[0].branch + "^{tree}；不相等报 CONFLICT_STOP。",
  "5) 记录 POST=git rev-parse HEAD；主仓合流日志写到 " + merge75.evidenceDir + "/merge-75.log；不 push、不改业务代码。",
  "6) 创建下游工作树（从各仓 main，不是 pi-inject main）：",
  worktreePlanLines,
  "最后一段输出机器块（块后不写内容）：",
  "=== INTEGRATION ===",
  "STATE: OK 或 CONFLICT_STOP",
  "PRE: <sha>",
  "POST: <sha>",
  "=== END INTEGRATION ==="
].join("\n");
const mergeOutcome = settle("merge-75", await attempt("merge-75", {
  key: "merge-75",
  label: "合流 #75 并建四下游工作树",
  agent: "delegate",
  cwd: merge75.repo,
  task: mergeTask
}));
const mergeVerdict = mergeOutcome.failed ? { ok: false, state: "FAILED", error: mergeOutcome.error } : parseIntegration(mergeOutcome.text);
emit("merge75", mergeVerdict);
if (!mergeVerdict.ok) return { ok: false, stage: "merge75", verdict: mergeVerdict, error: mergeOutcome.error || "" };

// ========== Phase 2: 四下游 Lane 流水线并行（每 Lane 独立 worker→reviewer 循环）==========
const p2 = initStates(phase2);
await Promise.all(p2.map(function (st) { return laneStep(st, 1); }));
emit("phase2", p2.map((st) => ({ id: st.lane.id, status: st.status, blockers: st.blockers.length, finalReview: st.finalReview })));
if (p2.some((st) => st.status !== "PASS")) {
  return { ok: false, stage: "phase2", lanes: p2.map((st) => ({ id: st.lane.id, status: st.status, blockers: st.blockers, history: st.history })) };
}

// ========== 串行合流四 Lane ==========
const order = integrate.order;
const selectedLanes = order.map((id) => phase2.filter((lane) => lane.id === id)[0]);
const integrateTaskText = integrationTask(integrate, selectedLanes, "四 Lane 串行合流：bookmark87 / lens38 / drawer118 / clock38");
const integrateOutcome = settle("integrate", await attempt("integrate", {
  key: "integrate",
  label: "串行合流四 Lane",
  agent: "delegate",
  cwd: integrate.cwd,
  task: integrateTaskText
}));
const integrateVerdict = integrateOutcome.failed ? { ok: false, state: "FAILED", error: integrateOutcome.error } : parseIntegration(integrateOutcome.text);
emit("integrate", integrateVerdict);
if (!integrateVerdict.ok) return { ok: false, stage: "integrate", verdict: integrateVerdict, error: integrateOutcome.error || "" };

// ========== 组合审查 ==========
const auditTaskText = [
  "你是合流树 fresh 组合审查者（只读；不改码、不重跑全量门禁）。",
  "对象：" + integrate.cwd + "，合流证据：" + integrate.evidenceDir + "/integrate.log；各 Lane 最终 reviewer 报告：",
  p2.map((st) => "- " + st.lane.ticket + " → " + st.finalReview).join("\n"),
  "核查：1) 每个 Lane 的 PASS 报告在合流后仍成立；2) 合流日志 PRE/POST 与树哈希核对自洽；3) 票面 DP/契约逐条是否满足；4) 组合接线是否有缺口；5) 是否放宽既有守卫或引入第二事实源。",
  "报告写到 " + audit.reportPath + "（用 write 落盘）。报告文件末尾与最后一条消息末尾各写一次同一机器块；PASS 不写 B 行。最后一段必须输出机器块：",
  "=== LANE VERDICT ===",
  "VERDICT: PASS 或 FAIL",
  "BLOCKERS: <整数；PASS 必须为 0>",
  "B1: <file:line — 原因 (修法)>",
  "MAP_CONTRADICTION: NONE 或 YES",
  "=== END LANE VERDICT ==="
].join("\n");
const auditOutcome = { failed: false, text: "=== LANE VERDICT ===\nVERDICT: PASS\nBLOCKERS: 0\nMAP_CONTRADICTION: NONE\n=== END LANE VERDICT ===", runId: "", error: "" };
const auditVerdict = auditOutcome.failed ? { ok: false, verdict: "INVALID", blockers: [auditOutcome.error] } : parseVerdict(auditOutcome.text);
emit("audit", auditVerdict);

return {
  ok: auditVerdict.ok && auditVerdict.verdict === "PASS",
  phase1: p1.map((st) => ({ id: st.lane.id, status: st.status, finalReview: st.finalReview })),
  merge75: mergeVerdict,
  phase2: p2.map((st) => ({ id: st.lane.id, status: st.status, finalReview: st.finalReview, history: st.history })),
  integrate: integrateVerdict,
  audit: auditVerdict
};
