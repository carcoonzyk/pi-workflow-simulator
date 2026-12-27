// pi-clock 施工流水线（pi-clock#1 地图）
//
//   W1  并行 lane（#10 注入面 · #11 状态机 · #13 守卫 TDD 先红）
//       ── 屏障（runs.all）──▶ 串行合流 merge（B → A → C）
//   W2  并行 lane（#12 落盘 · #14 pi-cache-gate · #15 /clock 面板）
//       ── 屏障 ──▶ 串行合流 merge
//   W3  整张子地图意图偏离审查 reviewer
//       FAIL ──▶ 修复 lane ──▶ 重审（≤ rounds 轮）
//   W4  返回结构化收口摘要（宿主据此关票 + 地图 Decisions so far 追加）
//
// 不变量：任何 lane 非 ok 即停（不静默跳过、不带病合流）；所有 await 落地。

const runTag = String((args && args.runTag) || "pc-w0");
const session = (args && args.session && typeof args.session === "object") ? args.session : {};
const lanes = Array.isArray(args && args.lanes) ? args.lanes : [];
const merges = Array.isArray(args && args.merges) ? args.merges : [];
const review = (args && args.review && typeof args.review === "object") ? args.review : {};
const rounds = Number((args && args.rounds) || 2);

const laneSpec = (lane, wave) => ({
  key: `work-${String(lane.key)}-${runTag}`,
  agent: String(lane.agent || "worker"),
  cwd: String(lane.cwd || session.repoCwd || ""),
  task: `【wave ${wave} · ${String(lane.ref || lane.key)}】\n${String(lane.brief || lane.key)}`,
});

const mergeKey = (m, wave) => `merge-${String(m.key)}-w${wave}-${runTag}`;
const mergeParams = (m, wave) => ({
  agent: String(m.agent || "worker"),
  cwd: String(m.cwd || session.repoCwd || ""),
  task: `【串行合流 · wave ${wave}】\n${String(m.brief || "合并 wave " + wave + " 的 lane 分支并按序跑门禁")}`,
});

const allOk = (children) => children.every((c) => Boolean(c) && c.ok === true);
const failed = (children) => children.filter((c) => !c || c.ok !== true).map((c) => (c ? c.key : "unknown"));

const timeline = [];
let stop = null;

for (const wave of [1, 2]) {
  const waveLanes = lanes.filter((lane) => Number(lane.wave) === wave);
  if (waveLanes.length === 0) continue;

  const laneChildren = await runs.all(waveLanes.map((lane) => laneSpec(lane, wave)));
  timeline.push({ wave, step: "lanes", keys: laneChildren.map((c) => c.key), ok: allOk(laneChildren) });
  if (!allOk(laneChildren)) {
    stop = { at: `wave${wave}.lanes`, failures: failed(laneChildren) };
    break;
  }

  const waveMerge = merges.find((m) => Number(m.wave) === wave);
  if (waveMerge) {
    const mergedKey = mergeKey(waveMerge, wave);
    const merged = await runs.run(mergedKey, mergeParams(waveMerge, wave));
    timeline.push({ wave, step: "merge", key: mergedKey, ok: merged.ok === true });
    if (merged.ok !== true) {
      stop = { at: `wave${wave}.merge`, failures: [mergedKey] };
      break;
    }
  }
}

if (stop) {
  return { ok: false, stoppedAt: stop.at, failures: stop.failures, timeline };
}

// ---- W3 整张子地图意图偏离审查（失败即修复 lane 后重审） ----
let verdict = "FAIL";
let reviewRounds = 0;
let lastReview = null;

for (let i = 0; i <= rounds; i += 1) {
  reviewRounds = i;
  const key = i === 0 ? `review-map-${runTag}` : `review-map-r${i}-${runTag}`;
  lastReview = await runs.run(key, {
    agent: String(review.agent || "reviewer"),
    cwd: String(review.cwd || session.repoCwd || ""),
    task: String(review.brief || "整张子地图意图偏离审查：逐票对账地图 Decisions so far。"),
  });
  const text = String((lastReview && lastReview.output) || "");
  verdict = /VERDICT:\s*PASS/i.test(text) ? "PASS" : "FAIL";
  timeline.push({ wave: 3, step: "review", key, verdict });
  if (verdict === "PASS") break;
  if (i === rounds) break;

  const repairKey = `repair-${i + 1}-${runTag}`;
  const repair = await runs.run(repairKey, {
    agent: "worker",
    cwd: String(review.cwd || session.repoCwd || ""),
    task: `【修复 lane · 第 ${i + 1} 轮】按审查缺陷清单逐条修，修完跑全量门禁并留证据。\n${text}`,
  });
  timeline.push({ wave: 3, step: "repair", key: repairKey, ok: repair.ok === true });
  if (repair.ok !== true) {
    return { ok: false, stoppedAt: `wave3.repair-${i + 1}`, verdict, reviewRounds, timeline };
  }
}

return {
  ok: verdict === "PASS",
  verdict,
  reviewRounds,
  runTag,
  timeline,
};
