// pi-bookmark#90 地图 · 修复波次施工（4 域 lane 并行 worker→reviewer 循环）
// 结构：args.lanes 四 lane → 每 lane 独立 worker→reviewer 循环（≤ maxRounds）→ 汇总 PASSED / BLOCKED。
// 合流/接线/终局门禁由主会话在工作流返回后串行执行（本脚本不碰热文件、不 push）。
const TAG = "pb-fix-wave";
const lanes = args.lanes;
const maxRounds = typeof args.maxRounds === "number" ? args.maxRounds : 3;

function fail(message) { throw new Error(TAG + ": " + message); }
function requireString(value, name) {
  if (typeof value !== "string" || value.length === 0) fail(name + " must be a non-empty string");
}
if (!Array.isArray(lanes) || lanes.length === 0) fail("args.lanes must be a non-empty array");
for (const lane of lanes) {
  for (const field of ["id", "ticket", "cwd", "evidenceDir"]) requireString(lane[field], "lane." + field);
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
function outputOf(result) { return result !== null && typeof result === "object" && typeof result.output === "string" ? result.output : ""; }
function settle(name, outcome) {
  return outcome.ok && outcome.result !== null && typeof outcome.result === "object" && outcome.result.ok === true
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
    return text.length > 0 && text !== "-" && text !== "—" && text !== "none" && text !== "N/A";
  });
  if (verdict === "PASS" && blockers.length > 0) return { ok: false, verdict: "INVALID", blockers: ["PASS 却带 B 行"] };
  if (verdict === "FAIL" && blockers.length === 0) return { ok: false, verdict: "INVALID", blockers: ["FAIL 却无 B 行"] };
  return { ok: true, verdict, blockers };
}
function headerNote(lane) {
  return [
    "## 身份与边界",
    "你是 " + lane.ticket + "（Lane " + lane.id + "）的施工参与者。唯一可写目录：" + lane.cwd,
    "禁止写主仓、禁止新建 worktree、禁止 push；热文件（src/surface/hooks.ts · src/surface/turn-receipts.ts · src/core/migrations.ts）禁写，所需接线写 " + lane.evidenceDir + "/contract/" + lane.id + ".md。",
    "直读工单：" + lane.ticket + "（正文 + 评论，含契约冻结评论）；不得依赖主会话转述。"
  ].join("\n");
}
function workerTask(lane, round, priorReview) {
  const lines = [
    headerNote(lane),
    "",
    "## 本轮：施工（第 " + round + "/" + maxRounds + " 轮）",
    "- 先读工单 " + lane.ticket + " 与契约冻结评论；按 TDD：先写可编译测试实测红，再最小实现转绿；禁删/松断言、禁吞异常、禁静默 skip。",
    "- 单文件 ≤300 行健康；300–500 警戒；>500 行必须拆同级模块；证据只写 " + lane.evidenceDir + "。",
    "- 全量门禁：" + "npm run gate" + "；完整日志落 " + lane.evidenceDir + "/r" + round + "/gate.log，末行输出 GATE: ALL GREEN 或 GATE: RED <原因>。",
    "- 生产路径可执行证据：真实入口/真实调用链命令输出落 " + lane.evidenceDir + "/r" + round + "/prod.log，写明哪段是生产路径、哪段是断言。",
    "- 票据报告：" + lane.evidenceDir + "/r" + round + "/manifest.json（ticket / round / baseCommit / headCommit / gate / prod / tests / changedFiles）。",
    "- 完成后提交到本工作树分支：git add -A && git commit -m \"feat/fix: " + lane.ticket + " 第 " + round + " 轮\"，确保 git status --porcelain 为空；不要 push。",
    "- 最后一条消息即写者报告正文（状态、提交 sha、门禁 rc、证据路径）。"
  ];
  if (priorReview.length > 0) lines.push("", "## 上一轮 fresh reviewer 判词原文（逐条修复，不要只改被点名的一行）", priorReview);
  return lines.join("\n");
}
function reviewerTask(lane, round) {
  return [
    headerNote(lane),
    "",
    "你是 fresh 独立 reviewer（第 " + round + " 轮）。只读：不改码、不提交、不重跑全量门禁。",
    "只审三件事：凭证验伪 / 偏离审查 / 意图对齐；允许单条定向只读命令证伪，禁止运行 npm run gate。",
    "工作树：" + lane.cwd + "（git log/show/diff/status 可查）；证据目录：" + lane.evidenceDir + "/r" + round + "。",
    "必答：1) 每条断言是否有证据文件/提交/代码证实；2) 是否越出写域或偷换语义；3) 是否删断言/放宽阈值/跳过用例/mock 冒充生产路径；4) 新增事实源/消费点是否至少有 1 个定向变异证伪；5) 尺寸与纪律。",
    "最后一段必须是机器块（块后不要再写任何内容）：",
    "=== LANE VERDICT ===",
    "VERDICT: PASS 或 FAIL",
    "BLOCKERS: <整数，等于 B 行条数；PASS 必须为 0>",
    "B1: <file:line — 原因 (修法)>",
    "MAP_CONTRADICTION: NONE 或 YES",
    "=== END LANE VERDICT ==="
  ].join("\n");
}
function runLane(lane) {
  const state = { id: lane.id, ticket: lane.ticket, status: "ACTIVE", round: 0, priorReview: "", workerRunId: "", reviewerRunId: "" };
  function step(round) {
    if (round > maxRounds) { state.status = "BLOCKED"; return Promise.resolve(state); }
    state.round = round;
    return attempt(lane.id + ".worker.r" + round, {
      key: lane.id + ".worker.r" + round,
      label: "施工 " + lane.ticket + " 第 " + round + " 轮",
      agent: "worker",
      cwd: lane.cwd,
      task: workerTask(lane, round, round === 1 ? "" : state.priorReview)
    }).then(function (workerOutcome) {
      const worker = settle("worker", workerOutcome);
      if (worker.failed) { state.status = "WORKER_FAILED"; state.error = worker.error; return state; }
      state.workerRunId = worker.runId;
      return attempt(lane.id + ".reviewer.r" + round, {
        key: lane.id + ".reviewer.r" + round,
        label: "复核 " + lane.ticket + " 第 " + round + " 轮",
        agent: "reviewer",
        cwd: lane.cwd,
        task: reviewerTask(lane, round)
      }).then(function (reviewOutcome) {
        const review = settle("reviewer", reviewOutcome);
        if (review.failed) { state.status = "REVIEWER_FAILED"; state.error = review.error; return state; }
        state.reviewerRunId = review.runId;
        const parsed = parseVerdict(review.text);
        if (parsed.ok && parsed.verdict === "PASS") { state.status = "PASSED"; state.priorReview = ""; return state; }
        if (!parsed.ok) { state.status = "REVIEW_INVALID"; state.error = parsed.blockers.join("; "); return state; }
        state.priorReview = review.text;
        return step(round + 1);
      });
    });
  }
  return step(1);
}

const states = await Promise.all(lanes.map(runLane));
const summary = states.map((state) => ({
  id: state.id, ticket: state.ticket, status: state.status, round: state.round,
  workerRunId: state.workerRunId, reviewerRunId: state.reviewerRunId, error: state.error || ""
}));

return {
  ok: summary.every((item) => item.status === "PASSED"),
  laneCount: lanes.length,
  lanes: summary
};
