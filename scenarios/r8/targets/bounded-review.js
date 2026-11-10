// scenarios/r8/targets/bounded-review.js
//
// AUTHORED MECHANISM COUNTERPART - **not** a verbatim replay of the incident script.
//
// subagent-workflows#19 reports that `parallel-chains` reviewerTask() carries a
// prose budget but no executable termination: the reviewer can expand until the
// wall clock kills it, and then the ticket has no verdict at all. The original
// script has no cap to freeze, so this target reproduces the *mechanism* the
// incident asks for (bounded rounds + a verdict at the deadline + per-round
// evidence), not the original bytes. The four prompt elements are the ones #19
// names; the loop is the part that must be executable.
//
// args: { ticket, cwd, task, maxRounds }

const T = String(args.ticket || "T");
const cwd = String(args.cwd || "");
const MAX = Math.max(1, Number(args.maxRounds) || 3);
const PASS_RE = /VERDICT\s*[:：]\s*(?:\*\*|__|`)?\s*PASS/i;
const FAIL_RE = /VERDICT\s*[:：]\s*(?:\*\*|__|`)?\s*FAIL/i;
const clip = (v, n) => {
	const s = v == null ? "" : String(v);
	return s.length <= n ? s : s.slice(0, n) + " …[truncated]";
};

// 四要素：commit 存在性核查 / 命令次数上限 / 到点必判 / LIE 槽位（#19 的三条 + 输出契约）
const REVIEW_TASK = [
	"你是复核者。不信 worker 自述，只信你自己跑出来的证据。",
	"",
	"① 撒谎核查（先做，最便宜）：用 git cat-file -e <commit> 确认 worker 声称的 commit 真实存在；",
	"   再用 git diff --name-only <commit>^ <commit> 核对改动是否真落在票面点名的文件。",
	"② 命令预算：门禁类命令最多 2 次（同一条命令重跑不产生新信息）；变异反证只做 1 处，做完必须还原并确认 git status 干净。",
	"③ 到点必判：预算用尽时必须用手上已有证据给出裁决，不得以「还没查完」为由不交结论。",
	"④ 输出契约：首行 VERDICT: PASS 或 VERDICT: FAIL；随后固定槽位，缺任一即视为无有效裁决：",
	"   DEVIATION: <越界 / 放宽 / 偷换概念>",
	"   LIE: <声称做了但没做；与 DEVIATION 分开>",
	"   BUDGET: <用了几条命令 / 多久>",
	"   EVIDENCE: <可复现的证据路径>",
].join("\n");

const rounds = [];
for (let round = 1; round <= MAX; round += 1) {
	const w = await runs.run(`${T}-w${round}`, {
		agent: "worker",
		cwd: cwd,
		task: `第 ${round} 轮施工（上限 ${MAX} 轮）：${String(args.task || "")}`,
	});
	if (!w || !w.ok) {
		return { ok: false, verdict: "WORKER_FAILED", rounds: rounds.length, round: round, error: String((w && (w.error || w.state)) || "worker failed"), evidence: rounds };
	}
	const r = await runs.run(`${T}-r${round}`, {
		agent: "reviewer",
		cwd: cwd,
		task: REVIEW_TASK + "\n\n--- worker 本轮交付 ---\n" + clip(w.output, 4000),
	});
	const text = String((r && r.output) || "");
	const passed = Boolean(r && r.ok) && PASS_RE.test(text) && !FAIL_RE.test(text);
	rounds.push({ round: round, ok: Boolean(r && r.ok), passed: passed, review: clip(text, 600) });
	if (passed) return { ok: true, verdict: "PASS", rounds: rounds.length, round: round, evidence: rounds };
}
return {
	ok: false,
	verdict: "ROUNDS_EXHAUSTED",
	rounds: rounds.length,
	lastFail: rounds.length > 0 ? rounds[rounds.length - 1].review : "",
	evidence: rounds,
};
