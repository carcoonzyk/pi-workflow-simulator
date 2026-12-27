// pi-bookmark#71 文档/注释清单计数对齐 + doc-fact-fence 守卫 · 离线循环施工工作流
//   impl-1（worker，laneCwd）→ review-N（reviewer）→ FAIL 则 repair-N → 再 review（≤ rounds）
// args: { runTag, laneCwd, ticketRef, rounds }

const runTag = String((args && args.runTag) || "pb71");
const laneCwd = String((args && args.laneCwd) || "");
const ticketRef = String((args && args.ticketRef) || "pi-bookmark#71");
const rounds = Number((args && args.rounds) || 2);

const IMPL_BRIEF = [
	"目标：按 pi-bookmark#71 施工稿（工单正文）落盘「文档/注释清单计数对齐 + doc-fact-fence 守卫」，只改本 worktree；逐字口径，不得自拟。",
	"工作目录 /mnt/tmp/lanes/pi-bookmark-71（分支 ticket-71-docfence，基线 main=43d8b96）。先 npm ci（若缺 node_modules）；改完 npm run gate（EXIT=0）并 commit（信息含 pi-bookmark#71）；不 push、不改主树、不关票；完成后用 onedev_comment 在 pi-bookmark#71 留一条施工留痕（或交付报告写明，由宿主代留）。",
	"事实源：BLOCK_KINDS=8（src/surface/blocks.ts:26-35）；api.on 注册 10 处 / 9 类事件（hooks.ts 8 + session-entry.ts 2，session_start 两处）。",
	"",
	"【W1 docs/agents/bookmark.md】",
	"- :85 heading 改为：## 注入面（8 块，逐字取自 `src/surface/blocks.ts`）",
	"- 表在 E 行后补两行（顺序按 BLOCK_KINDS）：",
	"  | F · 「⚠ F·修复令：本子健康检查未过」 | 有本且健康两问未过（未销写义务 > 0 或 指针复验失手 > 0）；先于 Δ / 告警 | warning |",
	"  | G · 「⛔ 交接令：换代交接前封禁改动类工具」 | 到 handoff 格进入交接态（handoff_pending）后（含需重投轮） | warning |",
	"【W2 skills/bookmark/references/architecture.md】",
	"- :13 中 `7 钩子 · 注入面 6 块` → `9 类事件 / 10 处注册钩子 · 注入面 8 块`",
	"- :34 `注入 6 块文本与 severity` → `注入 8 块文本与 severity`",
	"【W3 docs/wiring-debt.md（按现计数改写）】",
	"- :37-38 改为：钩子面：`src/surface/hooks.ts` 的 `SURFACE_HOOK_EVENTS` 8 条 + surface-3 的 `session_before_fork`（session-entry.ts 另注一次 `session_start`）= 9 类事件 / 10 处注册（`session_start` 两处）。",
	"- :82 `#9 行钩子数 = **8 类事件 / 9 处注册**（7 条 + \\`session_before_fork\\` = #29，\\`tool_result\\` 归 #32）` → `#9 行钩子数 = **9 类事件 / 10 处注册**（SURFACE_HOOK_EVENTS 8 条 + \\`session_before_fork\\`；\\`session_start\\` 两处）；`",
	"【W4 src / test 注释与标题（只改文本，不动断言逻辑）】",
	"- 所有「6 块」→「8 块」、「7 钩子」→「9 类事件 / 10 处注册钩子」、「六条 + tool_result」→「8 条（SURFACE_HOOK_EVENTS 唯一清单）」；`六条`若属其它事实（badness 六条信号、恢复六文件等）不动。",
	"- 范围：src/index.ts、src/surface/register.ts、src/surface/hooks.ts、src/surface/blocks.ts、src/signals/probe.ts、test/helpers/surface-golden.ts、test/surface-blocks.test.ts、test/surface-inject.test.ts、test/surface-inject-census.test.ts（多处）、test/surface-hooks.test.ts:137、test/surface-wiring-census.test.ts:160 等；以全仓 grep 旧短语清零为准（test 断言逻辑不降强度、不得删/松断言）。",
	"【W5 新守卫 test/doc-fact-fence.test.ts（从代码派生期望，不硬编码数字）】",
	"- 注入面表：docs/agents/bookmark.md heading 数字 == BLOCK_KINDS.length；表格数据行数 == BLOCK_KINDS.length；各行 severity 列序列 == BLOCK_KINDS.map(k => BLOCK_SEVERITIES[k])；F/G 行存在（含「修复令」「交接令」锚点）。",
	"- 钩子数：扫描 src/**/*.ts 的 api.on(\"…\") → 注册总数 10 / 去重 9；断言 architecture.md 与 wiring-debt.md 含「9 类事件」「10 处注册」「注入面 8 块」（按实际文件落点）。",
	"- 负向：docs/ skills/ src/ test/ 不含旧短语（注入面（6 块 / 注入面 6 块 / 6 块文本 / 7 钩子）。",
	"- 变异：删表行 / 改钩子计数文字 ⇒ 断言精准红（原子还原），报告留证。",
	"- npm run gate EXIT=0（记录例数）。",
].join("\n");

const REVIEW_BRIEF = [
	"独立只读评审 pi-bookmark#71（文档/注释清单计数对齐 + doc-fact-fence；worktree /mnt/tmp/lanes/pi-bookmark-71，分支 ticket-71-docfence，基线 main=43d8b96）。有 shell 可自跑 npm run gate 复核；无 shell 静态读。",
	"逐项核验（对照工单正文与 brief 逐字）：",
	"1) W1：docs/agents/bookmark.md 注入面 heading 8 块 + 表补 F/G 两行逐字（含 severity warning、触发措辞）。",
	"2) W2：architecture.md :13 「9 类事件 / 10 处注册钩子 · 注入面 8 块」、:34 「注入 8 块文本与 severity」。",
	"3) W3：wiring-debt.md :37-38、:82 按现计数 9 类事件 / 10 处注册。",
	"4) W4：src/test 注释与标题（6 块→8 块、7 钩子→9 类事件/10 处注册钩子、六条+tool_result→8 条）；未动断言逻辑/未松断言。",
	"5) W5：test/doc-fact-fence.test.ts 从 BLOCK_KINDS/BLOCK_SEVERITIES 与 api.on 扫描派生断言（不硬编码数字）、负向旧短语、变异；gate 全绿。",
	"6) 有无越界/自拟文本/漏改旧短语。",
	"只读，勿改文件。输出明确 VERDICT: PASS 或 VERDICT: FAIL（FAIL 附 blocker 清单 + 文件:行号 + 修法）；附 findings（watch 级）。",
].join("\n");

const REPAIR_LEAD =
	"按上一轮 reviewer 缺陷清单逐条修（只改本 worktree /mnt/tmp/lanes/pi-bookmark-71），仍按 pi-bookmark#71 落稿口径，不得自拟；修完报告改动文件并复跑 npm run gate。";

const timeline = [];
const implKey = `impl-${runTag}`;
const impl = await runs.run(implKey, {
	key: implKey,
	label: "文档计数对齐 + fence 首轮施工",
	agent: "worker",
	cwd: laneCwd,
	task: `【${ticketRef} · impl-1（离线循环施工）】\n${IMPL_BRIEF}`,
});
timeline.push({ step: "impl", key: implKey, ok: impl.ok === true });
if (impl.ok !== true) {
	return { ok: false, verdict: "NOT_REVIEWED", roundsUsed: 0, ticketRef, runTag, timeline };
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
		task: `【${ticketRef} · review-${i}】\n${REVIEW_BRIEF}`,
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
		task: `【${ticketRef} · repair-${i + 1}】\n${REPAIR_LEAD}\n\n【上一轮 reviewer 缺陷清单原文】\n${text}`,
	});
	timeline.push({ step: "repair", key: fixKey, ok: fix.ok === true });
	if (fix.ok !== true) {
		return {
			ok: false,
			verdict: "ABORTED",
			roundsUsed: roundsUsed + 1,
			stoppedAt: fixKey,
			ticketRef,
			runTag,
			timeline,
		};
	}
}

return {
	ok: verdict === "PASS",
	verdict,
	roundsUsed,
	lastReviewKey,
	ticketRef,
	runTag,
	timeline,
};
