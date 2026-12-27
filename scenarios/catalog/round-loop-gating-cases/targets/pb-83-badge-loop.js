// pi-bookmark#83 badge 改版 · 离线循环施工工作流
//   impl（worker，laneCwd）→ review（reviewer）→ FAIL 则 repair → 再 review（≤ rounds）
// args: { runTag, laneCwd, rounds }

const runTag = String((args && args.runTag) || "pb83");
const laneCwd = String((args && args.laneCwd) || "");
const rounds = Number((args && args.rounds) || 2);

const IMPL_BRIEF = [
	"【pi-bookmark#83 · impl（footer 徽标 3 格 ▄▆█ + 配色 S3）】",
	"目标：按 pi-bookmark#83 工单正文落稿（W1–W4，逐字口径）落盘：TIER_BADGE_GLYPHS = [\"▄\",\"▆\",\"█\"]（3 格：none/shallow/deep）；handoff 不占格且防御 clamp 到第 3 格；配色 当前=accent / 已过=text / 未到=dim；注释与 docs/SKILL 同步；守卫测试三态渲染逐字 + 字形常量 + handoff 防御 + 同值不重调不回归。",
	`工作目录 ${laneCwd}（分支 ticket-83-badge，基线 main=4e3f6d2）。先 npm ci（若缺 node_modules）；改完 npm run gate（EXIT=0）并 commit（信息含 pi-bookmark#83）；不 push、不改 main 主 tree、不关票。`,
	"落稿 = pi-bookmark#83 正文「落稿」W1–W4，不得自拟扩写；不得放宽既有断言。",
	"完成后用 onedev_comment 在 pi-bookmark#83 留施工留痕（改动文件、测试数、gate 退出码）。",
].join("\n");

const REVIEW_BRIEF = [
	`独立只读评审 pi-bookmark#83（badge 改版；worktree ${laneCwd}）。有 shell 可自跑 npm run gate 复核。`,
	"逐项核验：W1 字形 3 格 ▄▆█、格位 none/shallow/deep、handoff 不占格且防御 clamp；W2 配色 S3（当前 accent / 已过 text / 未到 dim）三态渲染逐字；W3 注释与 docs/SKILL 同步 + fence 计数；W4 守卫测试含精确常量断言与三态断言，未放宽既有断言；gate EXIT=0。",
	"只读勿改文件。输出明确 VERDICT: PASS 或 VERDICT: FAIL（FAIL 附 blocker 清单 + 文件:行号 + 修法）。",
].join("\n");

const REPAIR_LEAD =
	"按上一轮 reviewer 缺陷清单逐条修（只改本 worktree），仍按 pi-bookmark#83 落稿口径，不得自拟；修完复跑 npm run gate。";

const timeline = [];
const implKey = `impl-${runTag}`;
const impl = await runs.run(implKey, {
	key: implKey,
	label: "badge 改版施工",
	agent: "worker",
	cwd: laneCwd,
	task: IMPL_BRIEF,
});
timeline.push({ step: "impl", key: implKey, ok: impl.ok === true });
if (impl.ok !== true) {
	return { ok: false, verdict: "NOT_REVIEWED", roundsUsed: 0, ticketRef: "pi-bookmark#83", runTag, timeline };
}

let verdict = "FAIL";
let roundsUsed = 0;
let lastReviewKey = "";

for (let i = 0; i <= rounds; i += 1) {
	roundsUsed = i;
	const reviewKey = i === 0 ? `review-${runTag}` : `review-r${i}-${runTag}`;
	lastReviewKey = reviewKey;
	const review = await runs.run(reviewKey, {
		key: reviewKey,
		label: `第 ${i} 轮独立评审`,
		agent: "reviewer",
		cwd: laneCwd,
		task: REVIEW_BRIEF,
	});
	const text = String((review && review.output) || "");
	const pass = review.ok === true && /VERDICT:\s*PASS/i.test(text);
	verdict = pass ? "PASS" : "FAIL";
	timeline.push({ step: "review", key: reviewKey, ok: review.ok === true, verdict });
	if (pass) break;
	if (i === rounds) break;

	const fixKey = `repair-r${i + 1}-${runTag}`;
	const fix = await runs.run(fixKey, {
		key: fixKey,
		label: `第 ${i + 1} 轮修复`,
		agent: "worker",
		cwd: laneCwd,
		task: `${REPAIR_LEAD}\n\n【上一轮 reviewer 缺陷清单原文】\n${text}`,
	});
	timeline.push({ step: "repair", key: fixKey, ok: fix.ok === true });
	if (fix.ok !== true) {
		return { ok: false, verdict: "ABORTED", roundsUsed: roundsUsed + 1, stoppedAt: fixKey, ticketRef: "pi-bookmark#83", runTag, timeline };
	}
}

return { ok: verdict === "PASS", verdict, roundsUsed, lastReviewKey, ticketRef: "pi-bookmark#83", runTag, timeline };
