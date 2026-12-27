// @derived 2026-12-12 pi-app-drawer 子地图 #64 W1：4 lane 并行（worker→全量 gate）+ lane 内串行票序
// 分工：worker = 直读票面 + 施工 + 全量门禁唯一执行者 + 生产路径证据 + commit（不 push、不 merge）
//       reviewer = 凭证验伪/偏离/意图对齐 + 定向实测；禁重跑全量门禁；逐票给 verdict
//       宿主 = 唯一写者：串行合流、push、关单、前沿重扫
// 不变量：
//   L1 每 lane 必带 key/cwd/output/task/reviewOutput/reviewTask，缺一 → EMPTY，不裸失败
//   L2 派发禁止 model 与 timeoutMs
//   L3 lane 内票序由 task 文本强制（同文件单写者），workflow 只保证 bar「全 worker 完成→再评审」
//   L4 判词优先 structuredOutput.verdict，退化到文本 VERDICT: PASS/FAIL
//   L5 STATUS 只有 PASS / REVIEW_FAIL / EMPTY / NO_LANES
// args: { evidenceRoot, drawerSha, lanes:[{ key, label, cwd, output, task, reviewLabel, reviewOutput, reviewTask }] }

const S = args && typeof args === "object" ? args : {};
const lanes = Array.isArray(S.lanes) ? S.lanes : [];
const evidenceRoot = S.evidenceRoot ? String(S.evidenceRoot) : "";
const drawerSha = S.drawerSha ? String(S.drawerSha) : "";

const ST = { PASS: "PASS", REVIEW_FAIL: "REVIEW_FAIL", EMPTY: "EMPTY", NO_LANES: "NO_LANES" };

if (lanes.length === 0) {
  return [{ key: "none", status: ST.NO_LANES, evidenceRoot: evidenceRoot, drawerSha: drawerSha }];
}

const work = [];
const bad = [];
for (let i = 0; i < lanes.length; i = i + 1) {
  const L = lanes[i] || {};
  const ok = L.key && L.cwd && L.output && L.task && L.reviewOutput && L.reviewTask;
  if (!ok) {
    bad.push({ key: L.key ? String(L.key) : "lane-" + i, status: ST.EMPTY, reason: "lane-incomplete" });
    continue;
  }
  work.push({
    key: String(L.key) + "-work",
    label: String(L.label ? L.label : L.key),
    agent: "worker",
    model: "sonnet",
    cwd: String(L.cwd),
    output: String(L.output),
    task: String(L.task),
  });
}

const doneW = work.length > 0 ? await runs.all(work) : [];

const rev = [];
for (let i = 0; i < work.length; i = i + 1) {
  const L = lanes[i];
  const W = doneW[i] || {};
  const wtxt = typeof W.output === "string" ? W.output : "";
  rev.push({
    key: String(L.key) + "-review",
    label: String(L.reviewLabel ? L.reviewLabel : "review " + work[i].key),
    agent: "reviewer",
    cwd: String(L.cwd),
    output: String(L.reviewOutput),
    task: String(L.reviewTask) + "\n\n## worker 出口凭证（原文，未经宿主加工）\n" + (wtxt.length > 0 ? wtxt : "(empty)"),
  });
}

const doneR = rev.length > 0 ? await runs.all(rev) : [];

const out = [];
for (let i = 0; i < work.length; i = i + 1) {
  const L = lanes[i];
  const W = doneW[i] || {};
  const R = doneR[i] || {};
  const rtxt = typeof R.output === "string" ? R.output : "";
  const so = R.structuredOutput ? R.structuredOutput : null;
  let verdict = "UNPARSED";
  if (so && typeof so.verdict === "string") {
    verdict = String(so.verdict).toUpperCase();
  } else if (rtxt.indexOf("VERDICT: PASS") >= 0) {
    verdict = "PASS";
  } else if (rtxt.indexOf("VERDICT: FAIL") >= 0) {
    verdict = "FAIL";
  }
  let st = ST.REVIEW_FAIL;
  if (rtxt.length === 0) {
    st = ST.EMPTY;
  } else if (verdict === "PASS") {
    st = ST.PASS;
  }
  out.push({
    key: String(L.key),
    status: st,
    verdict: verdict,
    workerRunId: W.runId ? String(W.runId) : null,
    reviewRunId: R.runId ? String(R.runId) : null,
    workerReport: W.outputReference ? String(W.outputReference) : String(L.output),
    reviewReport: R.outputReference ? String(R.outputReference) : String(L.reviewOutput),
    workerOutputLength: typeof W.output === "string" ? W.output.length : 0,
    drawerSha: drawerSha,
  });
}
for (let i = 0; i < bad.length; i = i + 1) out.push(bad[i]);
return out;
