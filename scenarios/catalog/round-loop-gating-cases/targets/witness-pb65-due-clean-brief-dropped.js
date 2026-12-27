// pi-bookmark#65 到期清单后置确认（A2+B1）· 离线循环施工工作流
//
//   impl-1（worker，laneCwd）：按 #65 落稿实现 文本/投递/文档/守卫
//   ──▶ review-N（reviewer，laneCwd）：对抗评审；VERDICT: PASS 收口
//   ──▶ FAIL：repair-N（worker，laneCwd，带上一轮缺陷清单原文）──▶ 再 review（≤ rounds）
//
// args: { runTag, laneCwd, ticketRef, rounds }
// 不变量：impl/repair 非 ok 即停；review 必须显式 VERDICT: PASS；不越界、不 push、不关票。

const runTag = String((args && args.runTag) || "pb65");
const laneCwd = String((args && args.laneCwd) || "");
const ticketRef = String((args && args.ticketRef) || "pi-bookmark#65");
const rounds = Number((args && args.rounds) || 2);

const IMPL_BRIEF = [
	"目标：按 pi-bookmark#65 落稿实现「到期清单后置确认（A2+B1）」（文本+投递+文档+守卫），只改本 worktree。",
	"工作目录 /mnt/tmp/lanes/pi-bookmark-65（分支 ticket-65-due，基线 main=75f76b1）。先 npm ci（若缺 node_modules）；改完跑 npm run gate（EXIT=0）并 commit（信息含 pi-bookmark#65）；不 push、不改主树、不关票；完成后可用 onedev_comment 在 pi-bookmark#65 留一条施工留痕（若工具不可用则在交付报告写明，由宿主代留）。",
	"",
	"【W1 文本唯一事实源 src/surface/blocks.ts】",
	"- DUE_BLOCK_TITLE 改为：📒 pi-bookmark · 到期清单（本轮未降级）",
	"- DUE_BLOCK_HINT 改为：以下 ✅ 已降为 ❓（要保就复验写回 ✅ + 依据）：",
	"- 条目行不变：- {topic}：{assertion}（{evidence}）（recordDueItems 现有映射不动）",
	"- 文件头注与 DUE 注释同步：E 块语义 = rollover 后的「本轮降级名单」（不再写「换代前」）；追记 pi-bookmark#65",
	"- 同步 golden：test/helpers/surface-golden.ts 及以旧字面断言的测试（如 test/ops-handoff.test.ts 相关行）",
	"- E 文本字面量只允许出现在 blocks.ts 一处（surface-inject-census 文本唯一性守卫不得放松）",
	"",
	"【W2 投递（compress + handoff 两路统一）】",
	"- 删除 src/ops/compress-flow.ts 与 src/ops/handoff.ts 两处 port.notify(dueList, \"warning\")（不再走 ctx.ui.notify）",
	"- 仍须在 rolloverNotebook 之前算好 dueList（rollover 后 ✅ 已无）；在 rolloverNotebook 成功之后调用：",
	"  deliverBlock(buildBlockRequest({ kind: \"dueList\", content: renderDueBlock(dueList), dedupeKey: \"due:\" + sessionId + \":v\" + rolled.v, wake: true }))",
	"  · priority/ttl 取既有默认（100/1）；不传 onReceipt；不参与 seen/回执状态机",
	"  · kind \"dueList\" 已在 BLOCK_KINDS / BLOCK_SEVERITIES（warning）",
	"  · 通道沿用 deliverBlock：pi-inject 优先；可选 delivery deps（host/sendMessage）按 #60 交接令同形，由 surface 传入；缺省 globalThis.__piInject；双缺 ⇒ unavailable 不抛",
	"- compress：压缩、rollover、compressTransition（tier 进格）顺序照旧；清单在 rollover 成功后入队；下一次 turn_start 的 Δ 照旧（seen 不动）",
	"- handoff：rollover 后投递（清空 / seen=0 / 换段键 / 回放全部不动）；commitHandoffAfterAppend 回放入队 Δ v0→vN（wake:true / onReceipt / seen←v）不变",
	"- dueList 为空（无 ✅）⇒ 不投、不报错",
	"- 明确不改：planDowngradeFlips（仍无条件全降）；handoff_pending / 交接闸 / 提交判据；runNextFlow 状态机；无新表、无 protected、无 pending、无强制 ack",
	"",
	"【W3 文档逐字（不得改写/扩写）】",
	"1) docs/agents/bookmark.md 注入面表 E 行：",
	"| E · 「📒 pi-bookmark · 到期清单（本轮未降级）」 | rollover 后（压缩 / 换代）本轮有 ✅ 降为 ❓ | warning |",
	"并在「投递走 pi-inject（globalThis.__piInject）优先，桥缺席 / 抛错 → 降级 sendMessage。」句后新增一行：",
	"E 块在 rollover 之后投递（本轮降级名单）；模型按需复验写回 ✅ + 依据，不强制、不设豁免。",
	"2) docs/agents/bookmark.md 换代五步（替换旧句）：",
	"- **换代五步**：① rolloverNotebook（✅→❓ + downgraded 事件；open signal → stale）→ ② 到期清单（本轮降级名单，warning，pi-inject 后置投递；要保就复验写回 ✅ + 依据，不设豁免不强制）→ ③ 清空 → ④ seen = 0 → ⑤ 换段键（老段 terminal_tier = handoff、新段 gen + 1 · tier = none）+ 水位 reset + 停滞清零；资格 signal 由唯一编排在换代成功后消费。",
	"3) docs/DESIGN.md 换代五步（替换旧句）：",
	"- **换代五步**（顺序即事实）：① rolloverNotebook（记录模型降级 ✅→❓ + downgraded 生命周期事件；open signal → stale）→ ② 到期清单（本轮降级名单，warning，rollover 后经 pi-inject 投递；不设 protected 豁免、不强制复验）→ ③ 清空 → ④ seen = 0（下一轮 turn_start 投 Δ v0→vN 整本回放）→ ⑤ 换段键（老段 terminal_tier = handoff、新段 gen + 1 且 tier = none）+ 水位 reset + 停滞清零；资格 signal 由唯一编排 runNextFlow 在换代成功后消费（有本已 stale，无本 → escalated）。",
	"4) docs/DESIGN.md「换代 / 压缩接入记录模型」条（替换旧句）：",
	"- **换代 / 压缩接入记录模型**：rolloverNotebook 记录本子走系统写通道（到期清单 = ✅ 断言记录；derived-from 传递经状态机）；压缩与换代均在 rollover 之后经 pi-inject 投递「到期清单（本轮未降级）」（本轮由 ✅ 降为 ❓ 的断言；不设 protected 豁免、不强制复验；模型可事后复验写回 ✅ + 依据）；runCompressFlow 到期清单读记录集；**浅压 / 深压不清 seen、不回放整本**（#59 §8；压缩保留记事本块，下一次 turn_start 的正常 Δ 只发变更；整本回放只发生在换代清空之后）。#57「升档 = 执行该格行为」不变。",
	"5) docs/DESIGN.md 的 /bookmark-status 同步句：把「到期清单条数（✅ 断言记录）」补注为「到期清单条数（✅ 断言记录；即下一次 rollover 将降级的条数）」",
	"6) skills/bookmark/SKILL.md SOP 第 4 条（替换）：",
	"4. 看到「📒 到期清单（本轮未降级）」→ 里面是本轮由 ✅ 降为 ❓ 的断言；要保就复验并在 `bookmark_append` 写回 ✅ + 依据（不保则保持 ❓）。",
	"不改：architecture.md 模块名；/bookmark-status 代码与字段名；README（无该字样）。",
	"另：全仓 grep 旧字面「换代前」「将降为」，文档/提案残留（如 docs/acceptance/coldstart.md 之类）一律按本稿口径同步；测试夹具中的旧字面同步为新稿（不得留旧句在新守卫域）。",
	"",
	"【W4 守卫（红→绿 + 变异反证；既有断言全保留或加强）】",
	"① compress-flow：port.notify 不再收到 due warning（只收压缩回执）；pi-inject 桥替身（globalThis 或注入 host）收到 1 条 kind=dueList、severity=warning、content=新 E 文本逐字、dedupeKey=due:<sess>:v<rollover 后 v>、wake:true；投递在 rollover 之后且内容为降级前 ✅ 名单；无 ✅ ⇒ 不投",
	"② handoff：同 ①（不再 notify due；deliverBlock 一次；回放 Δ v0→vN 入队 / wake / 回执语义不变）",
	"③ 金标：新 title/hint 逐字；src/surface/blocks.ts 不再出现「换代前」「将降为」",
	"④ 文档守卫：docs/agents/bookmark.md / docs/DESIGN.md / skills/bookmark/SKILL.md 含新文案锚点（到期清单（本轮未降级）/ 已降为 / 不设豁免），且文档域无旧句「到期清单（换代前）」「将降为 ❓（要保就复验）」",
	"⑤ 变异反证并把结果写进报告：把旧 notify 写回 → 对应断言精准红；E 标题改回旧句 → 金标/守卫精准红；均原子还原",
	"门禁：npm run gate EXIT=0（记录例数）。",
].join("\n");

const REVIEW_BRIEF = [
	"独立只读评审 pi-bookmark#65（到期清单后置确认 A2+B1；worktree /mnt/tmp/lanes/pi-bookmark-65，分支 ticket-65-due，基线 main=75f76b1）。有 shell 可自跑 npm run gate 复核；无 shell 按静态读文件评审。",
	"逐项核验：",
	"1) W1：blocks.ts 新 title/hint 逐字（📒 pi-bookmark · 到期清单（本轮未降级）／以下 ✅ 已降为 ❓（要保就复验写回 ✅ + 依据）：）；旧字面「换代前」「将降为」不再出现；golden 与测试同步；文本唯一性守卫未放松。",
	"2) W2：两处 port.notify(dueList) 已删；dueList 在 rollover 前算、rollover 成功后经 deliverBlock 投递（kind dueList / severity warning / dedupeKey due:<sess>:v<rolled.v> / wake:true / 无 onReceipt）；compress 与 handoff 顺序与回放/seen/tier/清空不动；planDowngradeFlips、handoff_pending/交接闸/提交判据、runNextFlow 未改；无新表/protected/pending/强制 ack；无 ✅ 不投；双通道缺不抛。",
	"3) W3：docs/agents/bookmark.md、docs/DESIGN.md、skills/bookmark/SKILL.md 逐字落稿符合（可按对照稿核对）；其他文档无旧句残留。",
	"4) W4：守卫测试是否覆盖 ①–④ 且非恒真；变异反证是否真实（旧 notify / 旧标题写回 ⇒ 精准红）；gate 是否全绿。",
	"5) 有无越界改动与自相矛盾；是否擅改票面之外的文本口径。",
	"只读，勿改文件。输出明确 VERDICT: PASS 或 VERDICT: FAIL（FAIL 附 blocker 清单 + 文件:行号 + 修法）；附 findings（watch 级）。",
].join("\n");

const REPAIR_LEAD =
	"按上一轮 reviewer 缺陷清单逐条修（只改本 worktree /mnt/tmp/lanes/pi-bookmark-65），仍按 pi-bookmark#65 落稿口径，不得自拟或扩写文本；修完报告改动文件清单并复跑 npm run gate。";

const timeline = [];
const implKey = `impl-${runTag}`;
const impl = await runs.run(implKey, {
	key: implKey,
	label: "到期清单后置确认首轮施工",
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
