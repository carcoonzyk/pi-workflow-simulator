// scenarios/r8/targets/unbounded-review.js
//
// The **unbounded** form of the same mechanism: no cap, no exhaustion verdict -
// the loop keeps asking for another round. This is the shape #19 reports ("reviewer
// 可无限展开"): nothing inside the script can end it.
//
// The simulator exposes it without any wall-clock wait: the result table describes
// the rounds the scenario is willing to fund, and the next round is a launch the
// table does not describe, which is a runner fault (`unknown-call`) and therefore
// SIMULATION_ERROR. That is the "virtual watchdog": the world runs out of rounds,
// not a timer.
//
// args: { ticket, cwd, task }

const T = String(args.ticket || "T");
const cwd = String(args.cwd || "");
const PASS_RE = /VERDICT\s*[:：]\s*(?:\*\*|__|`)?\s*PASS/i;
const FAIL_RE = /VERDICT\s*[:：]\s*(?:\*\*|__|`)?\s*FAIL/i;
const REVIEW_TASK = [
	"你是复核者。不信 worker 自述，只信你自己跑出来的证据。",
	"最后一行必须是 VERDICT: PASS 或 VERDICT: FAIL。",
].join("\n");

for (let round = 1; ; round += 1) {
	const w = await runs.run(`${T}-w${round}`, { agent: "worker", cwd: cwd, task: `第 ${round} 轮施工：${String(args.task || "")}` });
	const r = await runs.run(`${T}-r${round}`, {
		agent: "reviewer",
		cwd: cwd,
		task: REVIEW_TASK + "\n\n--- worker 本轮交付 ---\n" + String((w && w.output) || ""),
	});
	const text = String((r && r.output) || "");
	if (PASS_RE.test(text) && !FAIL_RE.test(text)) return { ok: true, verdict: "PASS", rounds: round };
}
