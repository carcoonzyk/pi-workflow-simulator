// pi-bookmark#82 文档补记 · 离线循环施工工作流
//   impl（worker，laneCwd）→ review（reviewer）→ FAIL 则 repair → 再 review（≤ rounds）
// args: { runTag, laneCwd, rounds }

const runTag = String((args && args.runTag) || "pb82");
const laneCwd = String((args && args.laneCwd) || "");
const rounds = Number((args && args.rounds) || 2);

const IMPL_BRIEF = [
	"【pi-bookmark#82 · impl（文档补记 + 静态守卫）】",
	"目标：按 pi-bookmark#82 工单正文（落稿已固化）落盘「初始化闸首轮例外（已知边界）」文档补记与守卫测试；只改本 worktree，逐字口径不得自拟。",
	`工作目录 ${laneCwd}（分支 ticket-82-doc，基线 main=fbe1637）。先 npm ci（若缺 node_modules）；改完 npm run gate（EXIT=0）并 commit（信息含 pi-bookmark#82）；不 push、不改 main 主 tree、不关票。`,
	"落稿 = pi-bookmark#82 正文「落稿（书面用语）」整段，逐字写入 docs/agents/bookmark.md 的初始化闸相关小节；skills/bookmark/SKILL.md 留一行指针（指向该小节）。",
	"范围红线：只改文档 + 新增静态守卫测试（如 test/pb82-init-gate-first-turn-doc.test.ts）；**不得改任何运行时行为/源码逻辑**（不改 hooks.ts / turn_start / session_start / init-gate / pi-inject）。",
	"若仓库既有 docs 计数 fence 受新增小节影响，按实际同步（不得放宽既有断言）。",
	"完成后用 onedev_comment 在 pi-bookmark#82 留施工留痕（改动文件、测试数、gate 退出码）。",
].join("\n");

const REVIEW_BRIEF = [
	`独立只读评审 pi-bookmark#82（文档补记 + 静态守卫；worktree ${laneCwd}）。有 shell 可自跑 npm run gate 复核。`,
	"逐项核验：",
	"1) docs/agents/bookmark.md 新增「首轮例外（已知边界）」条款与 pi-bookmark#82 正文落稿逐字一致（含『第一次工具调用』『顺延一轮』『不做时序改造』）。",
	"2) skills/bookmark/SKILL.md 有指向该小节的指针。",
	"3) 新增静态守卫测试断言上述关键句（缺句应精准红），不绑定无关实现细节。",
	"4) 范围红线：git diff 无任何运行时源码逻辑变更（仅文档 + test）；既有断言未放松。",
	"5) npm run gate EXIT=0。",
	"只读勿改文件。输出明确 VERDICT: PASS 或 VERDICT: FAIL（FAIL 附 blocker 清单 + 文件:行号 + 修法）。",
].join("\n");

const REPAIR_LEAD =
	"按上一轮 reviewer 缺陷清单逐条修（只改本 worktree），仍按 pi-bookmark#82 落稿口径，不得自拟；修完复跑 npm run gate。";

const timeline = [];
const implKey = `impl-${runTag}`;
const impl = await runs.run(implKey, {
	key: implKey,
	label: "文档补记首轮施工",
	agent: "worker",
	cwd: laneCwd,
	task: IMPL_BRIEF,
});
timeline.push({ step: "impl", key: implKey, ok: impl.ok === true });
if (impl.ok !== true) {
	return { ok: false, verdict: "NOT_REVIEWED", roundsUsed: 0, ticketRef: "pi-bookmark#82", runTag, timeline };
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
		return { ok: false, verdict: "ABORTED", roundsUsed: roundsUsed + 1, stoppedAt: fixKey, ticketRef: "pi-bookmark#82", runTag, timeline };
	}
}

return { ok: verdict === "PASS", verdict, roundsUsed, lastReviewKey, ticketRef: "pi-bookmark#82", runTag, timeline };
