// pi-bookmark#78 子票串行施工工作流（#81 C → #80 B → #79 A）
//   每张子票：impl（worker）→ review（reviewer）→ FAIL 则 repair → 再 review（≤ rounds）
// args: { runTag, laneCwd, rounds }

const runTag = String((args && args.runTag) || "pb78");
const laneCwd = String((args && args.laneCwd) || "");
const rounds = Number((args && args.rounds) || 2);

const COMMON_TAIL = [
	`工作目录 " + laneCwd + "（分支 ticket-78-init，基线 main=0746296）。先 npm ci（若缺 node_modules）；改完 npm run gate（EXIT=0）并 commit（信息含票号）；不 push、不改主 tree、不关票。`,
	"落稿口径 = pi-bookmark#78 正文对应 W 段（逐字，不得自拟扩写）；每票完成后用 onedev_comment 在本票留一条施工留痕（写清改动文件、测试数、gate 退出码）。",
].join("\n");

const PHASES = [
	{
		tag: "c",
		ref: "pi-bookmark#81",
		label: "C·L1 轮询 loop 白名单 + docs 条款",
		implTask: [
			"【pi-bookmark#81 · impl（#78 W5）】",
			"目标：按 pi-bookmark#78 正文 W5 落盘「L1 轮询 loop 白名单 + docs 书面条款」。",
			"要点：src/signals/facts.ts loop 观察器对白名单工具不记 loop；唯一事实源常量 LOOP_EXEMPT_TOOLS（browser_wait_for_load / browser_wait_for / browser_console / browser_snapshot / browser_read_page / browser_page_info / browser_network_requests / browser_execute_js / browser_run_script / browser_navigate）；白名单外工具行为不变；守卫测试含正反例（白名单内 ×3 → 0 loop；bash ×3 → 1 loop；白名单不含 browser_click / browser_type）。",
			"docs/agents/bookmark.md 写入 #78 正文 W5 的「轮询类工具豁免（loop 硬事实白名单）」条款全文（书面用语）；docs/DESIGN.md 留指针；doc-fact-fence 计数同步。",
			COMMON_TAIL,
		].join("\n"),
		reviewTask: [
			"独立只读评审 pi-bookmark#81（#78 W5；worktree " + laneCwd + "）。有 shell 可自跑 npm run gate 复核。",
			"逐项核验：LOOP_EXEMPT_TOOLS 唯一事实源与 10 个工具名；loop 观察器对白名单不记信号、对非白名单照记；正反例守卫；docs 条款逐字 = pi-bookmark#78 W5 引文；DESIGN 指针；doc-fact-fence 未漂移；gate EXIT=0。",
			"只读勿改文件。输出明确 VERDICT: PASS 或 VERDICT: FAIL（FAIL 附 blocker + 文件:行号 + 修法）。",
		].join("\n"),
	},
	{
		tag: "b",
		ref: "pi-bookmark#80",
		label: "B·校验错误最小示例",
		implTask: [
			"【pi-bookmark#80 · impl（#78 W4）】",
			"目标：按 pi-bookmark#78 正文 W4 落盘「bookmark_append 校验错误最小示例」。",
			"要点三条（逐字）：① errors[].example（header-complete / id-shape / record-status-enum / evidence-resolvable 各自最小修正片段）+ 顶层 error.minimalExample（仅 state===null 首次建本拒收时给；与初始化令/宪法模板共用同一常量）；保留旧 message/hints，纯新增可选字段。② host schema 仅加强 description（header 字段名 goal/accept/nextStep；evidence 单字符串勿数组；status 按 kind 列全状态域）；不动校验路径、不加 additionalProperties:false；未知键兜底在 handler。③ 示例占位指针用 cmd:npm run gate；file: 只作说明性示例。",
			COMMON_TAIL,
		].join("\n"),
		reviewTask: [
			"独立只读评审 pi-bookmark#80（#78 W4；worktree " + laneCwd + "）。有 shell 可自跑 npm run gate 复核。",
			"逐项核验：四类 rule 的 example 字段与 message 保留；minimalExample 仅 state===null 门控；示例常量单一来源；schema description 加强但未收紧校验；cmd: 占位可解析；守卫测试；gate EXIT=0。",
			"只读勿改文件。输出明确 VERDICT: PASS 或 VERDICT: FAIL（FAIL 附 blocker + 文件:行号 + 修法）。",
		].join("\n"),
	},
	{
		tag: "a",
		ref: "pi-bookmark#79",
		label: "A·初始化闸 + 壳 v0 + 无本行为",
		implTask: [
			"【pi-bookmark#79 · impl（#78 W1–W3）】",
			"目标：按 pi-bookmark#78 正文 W1 / W2 / W3 落盘「初始化闸 + 宪法条款 + 未初始化容器 v0 + 无本/壳态行为」。",
			"要点：W1 宪法「五、初始化（初始化闸）」书面条款（全工具封禁口径、rendered 回执后才上闸、顶层+codemode nested 拦截、首次合法 header append 解锁、block 文案含两步与合法示例且 app id=bookmark）；W2 record_notebooks 壳行 state=uninitialized v=0、首次合法 header append 同事务激活 v1、壳态无 header 写入拒收、bookmark_read / /bookmark-status 壳态提示；W3 探针跳过（不建 pending 不冷却）、压缩/换代壳态 markRulerStale、missed_write 保留并附初始化指引；文档/守卫同步（constitution 源文、SKILL、docs/agents/bookmark.md、docs/DESIGN.md、block golden、doc-fact-fence 计数、闸 allow/deny 测试）。",
			COMMON_TAIL,
		].join("\n"),
		reviewTask: [
			"独立只读评审 pi-bookmark#79（#78 W1–W3；worktree " + laneCwd + "）。有 shell 可自跑 npm run gate 复核。",
			"逐项核验：宪法「五、初始化」条款与闸 allow/deny（顶层 + nested + 失败不解锁 + rendered 门控 + app_drawer 白名单）；壳 v0 行/激活事务/壳态拒收/读取与 status 提示；探针跳过 + markRulerStale + missed_write 保留；文档与守卫同步；gate EXIT=0。",
			"只读勿改文件。输出明确 VERDICT: PASS 或 VERDICT: FAIL（FAIL 附 blocker + 文件:行号 + 修法）。",
		].join("\n"),
	},
];

const timeline = [];
const summaries = [];

for (const ph of PHASES) {
	const implKey = `impl-${ph.tag}-${runTag}`;
	const impl = await runs.run(implKey, {
		key: implKey,
		label: `${ph.label} 施工`,
		agent: "worker",
		cwd: laneCwd,
		task: ph.implTask,
	});
	timeline.push({ step: `impl-${ph.tag}`, key: implKey, ok: impl.ok === true });
	if (impl.ok !== true) {
		return { ok: false, verdict: "ABORTED", stoppedAt: implKey, phases: summaries, timeline };
	}

	let verdict = "FAIL";
	let roundsUsed = 0;
	let lastReviewKey = "";
	for (let i = 0; i <= rounds; i += 1) {
		roundsUsed = i;
		const reviewKey = i === 0 ? `review-${ph.tag}-${runTag}` : `review-r${i}-${ph.tag}-${runTag}`;
		lastReviewKey = reviewKey;
		const review = await runs.run(reviewKey, {
			key: reviewKey,
			label: `${ph.label} 评审 ${i}`,
			agent: "reviewer",
			cwd: laneCwd,
			task: ph.reviewTask,
		});
		const text = String((review && review.output) || "");
		const pass = review.ok === true && /VERDICT:\s*PASS/i.test(text);
		verdict = pass ? "PASS" : "FAIL";
		timeline.push({ step: `review-${ph.tag}`, key: reviewKey, ok: review.ok === true, verdict });
		if (pass) break;
		if (i === rounds) break;

		const fixKey = `repair-r${i + 1}-${ph.tag}-${runTag}`;
		const fix = await runs.run(fixKey, {
			key: fixKey,
			label: `${ph.label} 修复 ${i + 1}`,
			agent: "worker",
			cwd: laneCwd,
			task: `【${ph.ref} · repair-${i + 1}】\n按上一轮 reviewer 缺陷清单逐条修（只改 " + laneCwd + "），仍按 pi-bookmark#78 对应 W 段落稿口径，不得自拟；修完复跑 npm run gate。\n\n【上一轮 reviewer 原文】\n${text}`,
		});
		timeline.push({ step: `repair-${ph.tag}`, key: fixKey, ok: fix.ok === true });
		if (fix.ok !== true) {
			return { ok: false, verdict: "ABORTED", stoppedAt: fixKey, phases: summaries, timeline };
		}
	}

	summaries.push({ ref: ph.ref, tag: ph.tag, verdict, roundsUsed, lastReviewKey });
	if (verdict !== "PASS") {
		return { ok: false, verdict: "FAIL", failedAt: ph.ref, phases: summaries, timeline };
	}
}

return { ok: true, verdict: "PASS", phases: summaries, timeline };
