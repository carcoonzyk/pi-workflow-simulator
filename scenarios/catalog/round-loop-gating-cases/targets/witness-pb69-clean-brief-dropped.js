// pi-bookmark#69/#70/#68 组合离线循环施工工作流
//   T1 #69 A3-x /tree 条件清零；T2 #70 假 Δ 标题；T3 #68 文档 /tree（A3-x 口径）
//   impl-1（worker，laneCwd）→ review-N（reviewer）→ FAIL 则 repair-N → 再 review（≤ rounds）
// args: { runTag, laneCwd, ticketRef, rounds }

const runTag = String((args && args.runTag) || "pb697068");
const laneCwd = String((args && args.laneCwd) || "");
const ticketRef = String((args && args.ticketRef) || "pi-bookmark#69");
const rounds = Number((args && args.rounds) || 2);

const IMPL_BRIEF = [
	"目标：按 pi-bookmark#69 + #70 + #68 三票落稿一次施工（三票工单正文/评论为准，以下为逐字口径；不得自拟）。",
	"工作目录 /mnt/tmp/lanes/pi-bookmark-69（分支 ticket-69-70-68，基线 main=3f94cc3，含 #66 已合入的 A1/B/C 术语与 handoffConfirm）。先 npm ci（若缺 node_modules）；改完 npm run gate（EXIT=0）并 commit（信息含 pi-bookmark#69 / #70 / #68）；不 push、不改主树、不关票；完成后用 onedev_comment 在三票各留一条施工留痕（或交付报告写明，由宿主代留）。",
	"注意：行号/文档旧句以现场 grep 为准（#66 已改过多处措辞）。逐字口径以本 brief 为准；代码标识/命令在文档中按仓库惯例用反引号包裹，字句不得改。",
	"",
	"【T1 · pi-bookmark#69 A3-x：/tree 条件清零】",
	"W1 新增纯函数 latestBookmarkInjectionVersion（export from src/ops/session-hooks.ts 或同级新模块）：",
	"  signature: (entries: readonly SessionEntry[]) => number | undefined",
	"  输入 = 模型可见 custom_message 条目序列（根→叶序；W2 已过滤）。",
	"  逐条识别：复用 isNotebookEntry（src/ops/compress.ts 既有识别器）；取模型可见正文：",
	"    · customType === \"pi-bookmark-notebook\" → content 全文（降级通道无壳）",
	"    · customType === \"pi-inject\" → 截 ⟦a:pi--bookmark-notebook⟧ … ⟦/a:pi--bookmark-notebook⟧ 段（同条目可能并排其它插件块）",
	"    · 无壳取原 content",
	"  首行解析（复用 blocks.ts FULL_TITLE_PREFIX / DELTA_TITLE_PREFIX，不得另写文本副本）：",
	"    · 以 FULL_TITLE_PREFIX 开头 → 取其后 v(\\d+)",
	"    · 以 DELTA_TITLE_PREFIX 开头 → 解析 v(\\d+) → v(\\d+)，取 toV（右值）",
	"    · 其它块（宪法 / 告警 / 探针 / 到期清单 / 修复令 / 交接令 / 预算短提示）→ 跳过、不重置上次解析结果",
	"  返回最后一条成功解析的 toV；无 → undefined（解析失败按 undefined = 安全侧清零）。",
	"W2 接线（src/surface/hooks.ts 的 session_tree handler + src/ops/session-hooks.ts recordTreeRollback）：",
	"  - hooks.ts session_tree：读 ctx → branchVisibleEntriesOf(ctx) → recordTreeRollback(store, sessionId, event, branchVisible)。",
	"  - branchVisibleEntriesOf(ctx)：优先 ctx.sessionManager.buildSessionProjection?.()：取 sourceEntry 为 custom_message 且 messages.length > 0 的条目（context_edit replacement=null ⇒ messages:[] 必须排除）；缺该方法 ⇒ 回退 ctx.sessionManager.buildContextEntries?.() 过滤 custom_message；两者皆缺 ⇒ []（保守 ⇒ undefined ⇒ seen=0）。能力探测写法参照 src/surface/tools.ts 的 ctx.sessionManager 探测惯例。",
	"  - recordTreeRollback(store, sessionId, event, branchEntries)（新参必填）：tree_rollback signal 照旧（severity info，oldLeafId → newLeafId）；const seenNow = store.getSeenVersion(sessionId); const v = latestBookmarkInjectionVersion(branchEntries)；若 v !== undefined && v === seenNow && seenNow > 0 ⇒ 不写 store（保留 seen）；否则 store.setSeenVersion(sessionId, 0)。返回值保留原结构（可加字段）。",
	"  - 不改：store 表/schema、其它 seen 写点（trigger/turn-receipts/handoff/session-entry/shutdown）、回执状态机。",
	"W3 守卫（红→绿 + 变异；既有断言保留/按新语义更新，禁删/松）：",
	"  · 纯函数单测：全量 vN / Δ vA→vB 取 toV / 降级通道无壳 / pi-inject 多插件块并排只截 bookmark 段 / 宪法·告警·探针·到期·修复令·交接令·预算短提示跳过 / 坏头或空 entries → undefined。",
	"  · 钩子集成：保留分支（branchV==seen>0 ⇒ store.seen 不变）；v != seen ⇒ seen=0；分支无注入 ⇒ 0；seen=0 ⇒ 仍 0；projection 过滤（handoff 清空后 raw 有注入但 messages=[] ⇒ 判无 ⇒ seen=0）；缺 buildSessionProjection 回退 buildContextEntries。现有「/tree 后 seen=0」测试按条件语义更新。",
	"  · 变异：去掉 messages 过滤 / 去掉 seen>0 / parser 取 fromV ⇒ 对应断言精准红，原子还原。",
	"",
	"【T2 · pi-bookmark#70 假 Δ 标题】",
	"- src/surface/trigger.ts deltaDecisionOf 记录模型路径（projection !== undefined）：当 previousProjection === undefined && input.seen > 0 ⇒ content = renderFullBlock(notebook.v, notebook.markdown)（复用 blocks.ts renderFullBlock；notebook.markdown 即 view.text 投影正文）——标题「📒 pi-bookmark · 全量 vN」+ 整本正文，不再写假 Δ 标题。",
	"  · input.seen === 0 保持现行 renderRecordDeltaBlock（Δ v0→vN 整本回放）不变；",
	"  · legacy markdown 本子路径不改；",
	"  · 其余不变：dedupeKey / seen 推进 / receipt 语义 / priority / ttl / decision.kind 仍为 delta。",
	"- 守卫：新增用例（无 snapshot 且 store.seen=5、本子 v=6 ⇒ content 以 FULL_TITLE_PREFIX 开头「全量 v6」、不含「Δ v5 → v6」；rendered 后 seen←6）；回归（seen=0 ⇒ 仍 Δ v0→vN；有 snapshot(v5)、seen=5,v=6 ⇒ 仍正常增量 Δ）；变异（条件去掉 seen>0 ⇒ seen=0 用例红；条件回退 ⇒ 新用例红；原子还原）。",
	"",
	"【T3 · pi-bookmark#68 文档 /tree（A3-x 口径，逐字）】",
	"- docs/agents/bookmark.md 新增小节（置于「换代交接闸」后 /「footer 整梯条徽标」前）：",
	"## 会话钩子（session hooks）",
	"",
	"- `session_before_compact`：宿主 compaction 全禁（一律 cancel）。",
	"- `session_tree`（/tree 回滚）：写一条 `tree_rollback` signal（severity info，evidence `oldLeafId → newLeafId`）；并按新分支的模型可见上下文判定（`ctx.sessionManager.buildSessionProjection` 优先，缺 API 回退 `buildContextEntries`；context_edit 省略的注入不参与）：最新 pi-bookmark 注入版本 == 当前 `seen`（且 `seen>0`）⇒ 保留 `seen`（不重放）；否则 `seen = 0` → 下一 `turn_start` 投 `Δ v0→vN` 整本回放。不动本子、不换代。",
	"- `session_shutdown`：有本才落盘（`seen`）；旧 markdown 本子记一条 `session_shutdown` history；记录本子不写旧表；不编造内容。",
	"",
	"- docs/DESIGN.md 新增一条（置于「清空 = 逐条 context_edit」/「handoff 换代五步」附近）：",
	"- **session_tree（/tree 回滚）**：`recordTreeRollback` 写 `tree_rollback` signal（severity info，`oldLeafId → newLeafId`）；并按新分支模型可见上下文（`buildSessionProjection` 优先、缺 API 回退 `buildContextEntries`；context_edit 省略项不计）判定：最新 pi-bookmark 注入版本 == 当前 `seen`（且 `seen>0`）⇒ 保留 `seen`（不重放），否则 `seen = 0` → 下一 `turn_start` 投 `Δ v0→vN` 整本回放；不动本子、不换代。",
	"- 守卫锚点：docs/agents/bookmark.md 与 docs/DESIGN.md 均含 session_tree / tree_rollback / 保留 seen / 整本回放 / buildSessionProjection；不碰 SKILL。",
	"",
	"【共同】守卫全绿、npm run gate EXIT=0（记录例数）。",
].join("\n");

const REVIEW_BRIEF = [
	"独立只读评审 pi-bookmark#69 + #70 + #68 组合施工（worktree /mnt/tmp/lanes/pi-bookmark-69，分支 ticket-69-70-68，基线 main=3f94cc3）。有 shell 可自跑 npm run gate 复核；无 shell 静态读。",
	"逐票核验（对照三票工单正文/评论与 brief 口径）：",
	"1) #69 A3-x：latestBookmarkInjectionVersion（isNotebookEntry 识别；pi-bookmark-notebook / pi-inject ⟦a:pi--bookmark-notebook⟧ 段截取；FULL_TITLE_PREFIX/DELTA_TITLE_PREFIX 解析；其它块跳过；失败 undefined）；hooks session_tree 传 branchVisibleEntriesOf(ctx)（buildSessionProjection 优先 + messages.length>0 过滤，缺 API 回退 buildContextEntries，双缺 []）；recordTreeRollback(v===seen && seen>0 ⇒ 保留；否则 seen=0);未改 store/schema/其它 seen 写点/回执状态机；守卫 3 项 + 变异反证 + projection 过滤用例。",
	"2) #70 假 Δ 标题：trigger deltaDecisionOf previousProjection===undefined && seen>0 ⇒ renderFullBlock(v, markdown)；seen=0 走 Δ v0→vN 不变；legacy 不改；dedupeKey/seen/receipt/kind 不变；新增用例 + 回归 + 变异。",
	"3) #68 文档：docs/agents/bookmark.md 新小节（会话钩子）三条 + docs/DESIGN.md session_tree 条逐字（字句按稿；标识符反引号）；守卫锚点（session_tree / tree_rollback / 保留 seen / 整本回放 / buildSessionProjection）。",
	"4) 有无越界/自拟文本；是否删/松既有断言；golden/守卫同步；变异是否真红且原子还原；npm run gate EXIT=0。",
	"只读，勿改文件。输出明确 VERDICT: PASS 或 VERDICT: FAIL（FAIL 附 blocker 清单 + 文件:行号 + 修法）；附 findings（watch 级）。",
].join("\n");

const REPAIR_LEAD =
	"按上一轮 reviewer 缺陷清单逐条修（只改本 worktree /mnt/tmp/lanes/pi-bookmark-69），仍按 pi-bookmark#69/#70/#68 落稿口径，不得自拟；修完报告改动文件并复跑 npm run gate。";

const timeline = [];
const implKey = `impl-${runTag}`;
const impl = await runs.run(implKey, {
	key: implKey,
	label: "组合票首轮施工（#69/#70/#68）",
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
