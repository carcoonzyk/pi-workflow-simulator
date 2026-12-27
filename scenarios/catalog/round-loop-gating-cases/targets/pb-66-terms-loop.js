// pi-bookmark#66 语义判据与术语收口（A1 + B + C）· 离线循环施工工作流
//
//   impl-1（worker，laneCwd）→ review-N（reviewer）→ FAIL 则 repair-N → 再 review（≤ rounds）
// args: { runTag, laneCwd, ticketRef, rounds }

const runTag = String((args && args.runTag) || "pb66");
const laneCwd = String((args && args.laneCwd) || "");
const ticketRef = String((args && args.ticketRef) || "pi-bookmark#66");
const rounds = Number((args && args.rounds) || 2);

const IMPL_BRIEF = [
	"目标：按 pi-bookmark#66 施工稿（评论 #14276）落盘 A1 交接事件判据 + B 复验术语 + C 换代术语，只改本 worktree。逐字口径，不得自拟或扩写文本。",
	"工作目录 /mnt/tmp/lanes/pi-bookmark-66（分支 ticket-66-terms，基线 main=5b2ebb8）。先 npm ci（若缺 node_modules）；改完 npm run gate（EXIT=0）并 commit（信息含 pi-bookmark#66）；不 push、不改主树、不关票；完成后用 onedev_comment 在 pi-bookmark#66 留一条施工留痕。",
	"符号正确名：handoffPending（评论 #14276 里出现的 handoffPendding 是笔误，以代码现名为准）。",
	"",
	"【W1 A1 代码：src/surface/tools.ts + 工具面】",
	"1. APPEND_PARAMETERS 增 handoffConfirm（type boolean，description：仅交接态：true = 确认换代并解锁；缺省 = 普通 append 只写库）；AppendParams 加 handoffConfirm?: boolean；bookmark_append description 的参数串补 handoffConfirm?。",
	"2. 非交接态带 handoffConfirm === true：零写入拒收 {ok:false, error:{code:\"HANDOFF_NOT_PENDING\", message:\"当前不在交接态（handoff_pending 缺席）；handoffConfirm 只在交接态合法\", hints:[…]}}。",
	"3. commit 条件改为：handoffPending !== null && receipt.ok && params.handoffConfirm === true && port !== undefined。",
	"4. handoffConfirm 不进 AppendEvent（toAppendEvent 剥离，仅作工具参数）；handoffPending !== null && receipt.ok && handoffConfirm !== true ⇒ 只写库、不 commit、不标重投、不改 pending；handoffPending !== null && !receipt.ok 保持现状（零写入 + markHandoffNeedsRedeliver）。",
	"5. 不改：handoff_pending 表结构、交接闸 allow/deny、rollover/清空/回放语义、18 条校验。",
	"",
	"【W2 A1 注入面与文本（逐字）】",
	"A) src/surface/blocks.ts 四处：",
	"  1) HANDOFF_ORDER_TEMPLATE 首行改为：模板（bookmark_append 参数；提交换代确认须带 handoffConfirm: true，不带则只写库不换代）：",
	"     模板行末新增一行：  handoffConfirm: true",
	"  2) HANDOFF_ORDER_UNLOCK_LINE 改为：解锁条件：调用 bookmark_append 提交交接事件（带 handoffConfirm: true），过机械校验后自动换代（清空上下文）并解锁；不带该字段的 append 只写库，不换代。",
	"  3) HANDOFF_BLOCK_TEXT 第 3 行改为：请用 bookmark_append 提交交接事件（handoffConfirm: true）：过机械校验后自动换代（清空上下文）并解锁；不带该字段的 append 只写库。",
	"  4) BUDGET_HINT_LINES.handoffOrder 改为：⛔ 交接令：本子已进入换代交接态（投递块超预算）请调用 bookmark_append 提交交接事件（带 handoffConfirm: true；过校验后自动换代并解锁）",
	"B) bookmarks docs：",
	"  1) docs/agents/bookmark.md 工具表 bookmark_append 行参数串补 handoffConfirm?；",
	"  2) 升档表 deep→handoff 行改：→ bookmark_append 交接事件（handoffConfirm: true）→ 换代（executeHandoff：清空 context_edit replacement = null + 换段键，新段 gen + 1）；",
	"  3) 交接闸段第 2 段改：模型用 bookmark_append 提交交接事件（带 handoffConfirm: true）：非法拒收零写入并保持交接态；合法落库后自动换代（rolloverNotebook → #58 清空 → 段 gen+1 / tier none / 水位 reset / seen=0 → 消费资格 signal → 清 pending 解锁 → 入队回放 Δ v0→vN）。不带该字段的 append 只写库、保持交接态。",
	"  4) docs/DESIGN.md §交接 4. 改为：4. **模型动作 = bookmark_append 交接事件（handoffConfirm: true）**：校验失败 ⇒ 拒收零写入 + 缺口提示 + 保持交接态（标重投）；不带该字段的 append 只写库、保持交接态；合法且带确认 ⇒ 落库 → rolloverNotebook（✅→❓ + downgraded 事件）→ #58 清空（context_edit replacement = null）→ 段 gen+1 / 新段 tier=none / 旧段 terminal_tier=handoff / 水位 reset / seen=0 → 消费升档资格 signal（open→escalated）→ 清 handoff_pending（解锁）→ 入队回放 Δ v0→vN（onReceipt + wake:true）；",
	"C) golden 测试同步：HANDOFF_ORDER 文本（template + unlock line）、HANDOFF_BLOCK_TEXT、BUDGET_HINT handoffOrder、工具 description snapshot（如有）。",
	"",
	"【W3 B 复验术语（逐字定义 + 用词对齐）】",
	"- docs/agents/bookmark.md「判读口径」区新增三条（逐字）：",
	"  · 指针复验：checkRecordPointers(records.evidence + header.nextStep) 逐条裁决（file:line 查盘；test:/#票/cmd/URL 仅格式；receipt 查表；deferred 不计失手）；失手 ⇒ 修复闸 / 记录 needs-recheck。",
	"  · 复验写回：读 evidence 目标现状确认断言仍成立，再以 bookmark_append 写回 ✅ + 依据（过 18 条机械校验与指针复验门；状态翻转自动落 lifecycle 事件 kind=verified）。",
	"  · verified：状态翻转（❓→✅ / proposed→accepted / needs-recheck→accepted 等）自动落的 lifecycle 事件名，不是独立动作。",
	"- skills/bookmark/SKILL.md 第 4 条改为：4. 看到「📒 到期清单（本轮已降级）」→ 里面是本轮由 ✅ 降为 ❓ 的断言；要保就复验写回（读依据确认仍成立后 bookmark_append 写回 ✅ + 依据；不保则保持 ❓）。",
	"- docs/agents/bookmark.md:92/131/144 与 docs/DESIGN.md 相关句统一用「指针复验 / 复验写回」，不裸用歧义「复验」。",
	"",
	"【W4 C 换代术语（仅文案/注释；不改函数名/标识符/行为）】",
	"- 约定：rollover / 降级 = ✅→❓（rolloverNotebook；compress 与 handoff 两点都调）；换代 = handoff 整体（降级 + 清空 context_edit + seen=0 + 换段键 gen+1）。",
	"- docs/DESIGN.md「换代五步」标题 →「handoff 换代五步」；正文 ① 称「rolloverNotebook（降级 ✅→❓…）」；docs/agents/bookmark.md「换代五步」→「handoff 换代五步」；句中指 rollover 的「换代」改「降级（rollover）」，指 handoff 整体的保留「换代」。",
	"- docs/agents/bookmark.md 升档表 / 压缩章、src 注释（compress-flow.ts · handoff.ts · rollover.ts · blocks.ts · hooks.ts 等）同规则替换；不改任何标识符。",
	"",
	"【W5 守卫（红→绿 + 变异反证；既有断言保留/加强）】",
	"- A1 正/负/边界测试：交接态普通 append ⇒ 不换代（pending 保持、无 executeHandoff、不标重投）；handoffConfirm=true 且 receipt.ok ⇒ 换代 + 清空 + 解锁；handoffConfirm=true 校验失败 ⇒ 零写入 + 保持 + 重投；非交接态 handoffConfirm=true ⇒ 拒收 HANDOFF_NOT_PENDING 零写入；handoffConfirm 不进 AppendEvent。",
	"- 金标：blocks.ts 四处新文本逐字。",
	"- 文档守卫：手册/DESIGN 含术语三条锚点与 handoffConfirm 锚点；C 术语抽查（「handoff 换代五步」出现、rollover 处不再误叫换代）。",
	"- 变异反证：把普通 append 当提交条件 / 文本改回旧句 ⇒ 对应断言精准红，原子还原。",
	"- npm run gate EXIT=0（记录例数）。",
].join("\n");

const REVIEW_BRIEF = [
	"独立只读评审 pi-bookmark#66（A1+B+C；worktree /mnt/tmp/lanes/pi-bookmark-66，分支 ticket-66-terms，基线 main=5b2ebb8）。有 shell 可自跑 npm run gate 复核；无 shell 静态读。",
	"对照工单评论 #14276（施工稿）逐条核验：",
	"1) W1：APPEND_PARAMETERS/AppendParams/description 增 handoffConfirm?；commit 条件 = handoffPending&&receipt.ok&&handoffConfirm===true&&port；普通 append 不 commit 不标重投；非交接态带 true ⇒ HANDOFF_NOT_PENDING 零写入；handoffConfirm 不进 AppendEvent；未改表/闸/回放/18 条校验。",
	"2) W2：blocks.ts 四处文本逐字（template 首行 + handoffConfirm 行 / unlock line / block text 第3行 / budget hint）；bookmark.md 三处 + DESIGN §交接 4. 逐字；golden 同步。",
	"3) W3：手册三条术语定义逐字；SKILL 第 4 条用词对齐；文档不再裸用歧义「复验」。",
	"4) W4：rollover=降级 / handoff=换代 文案注释约定落实（标题「handoff 换代五步」等）；无函数名/标识符/行为改动。",
	"5) W5：A1 正负边界测试、金标、文档守卫、变异反证真实（普通 append 触发 commit / 旧文本 ⇒ 精准红）；gate 全绿。",
	"只读，勿改文件。输出明确 VERDICT: PASS 或 VERDICT: FAIL（FAIL 附 blocker 清单 + 文件:行号 + 修法）；附 findings（watch 级）。",
].join("\n");

const REPAIR_LEAD =
	"按上一轮 reviewer 缺陷清单逐条修（只改本 worktree /mnt/tmp/lanes/pi-bookmark-66），仍按 pi-bookmark#66 施工稿（评论 #14276）逐字口径，不得自拟；修完报告改动文件并复跑 npm run gate。";

const timeline = [];
const implKey = `impl-${runTag}`;
const impl = await runs.run(implKey, {
	key: implKey,
	label: "语义判据与术语收口首轮施工",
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
