// pi-bookmark#73 上下文治理容量通道（#72 D1–D6）· 离线循环施工工作流
//   impl-1（worker，laneCwd）→ review-N（reviewer）→ FAIL 则 repair-N → 再 review（≤ rounds）
// args: { runTag, laneCwd, ticketRef, rounds }

const runTag = String((args && args.runTag) || "pb73");
const laneCwd = String((args && args.laneCwd) || "");
const ticketRef = String((args && args.ticketRef) || "pi-bookmark#73");
const rounds = Number((args && args.rounds) || 2);

const IMPL_BRIEF = [
	"目标：按 pi-bookmark#73 施工稿（工单正文）落盘「上下文治理·容量通道」：按模型先验 JSON + waterline 资格 + knee 指纹 + 饱和探针降频 + 理由/状态/文档守卫。逐字口径，不得自拟；发现概念冲突停工上报。",
	"工作目录 /mnt/tmp/lanes/pi-bookmark-73（分支 ticket-73-context，基线 main=deac284）。先 npm ci（若缺 node_modules）；改完 npm run gate（EXIT=0）并 commit（信息含 pi-bookmark#73）；不 push、不改主树、不关票；完成后用 onedev_comment 在 pi-bookmark#73 留一条施工留痕（或报告写明，由宿主代留）。",
	"关键现址（先读再改，行号以现场为准）：config 读面 src/signals/decider.ts readDeciderConfig / src/ops/attention-rules.ts defaultConfigPath；escalation src/ops/escalation-gate.ts（EscalationSource :36 / requestEscalation :67 / openQualificationSignals :54 / settleEscalation :95）；turn_start 接线 src/surface/hooks.ts（runtime.turnStart，ctx.getContextUsage()/ctx.model 可取：ExtensionContext.model）；hazard knee src/ops/hazard-state.ts readKnee/writeKnee、src/ops/bucket-hazard.ts modelKey/setModelKey、src/signals/pressure.ts createFixedKnee；探针冷却 src/ops/attention-rules.ts（cooldownRoundsLeft / PROBE_COOLDOWN_ROUNDS / askAllowed）；status src/surface/status.ts StatusReport/renderStatusReport；文档 docs/agents/bookmark.md；守卫 test/doc-fact-fence.test.ts 等。",
	"",
	"【W1 配置面 context 段】",
	"- 读 ~/.pi/agent/pi-bookmark.json 的 context 段（与 decider/probe 同文件，不破坏现有解析）。内置默认：",
	"  { enabled: true, hard: { usageRatio: 0.85 }, soft: { uHard: \"auto\" }, softBounds: { uHard: [0.2, 0.7] }, probe: { saturationCooldownRounds: 3 } }",
	"- context.models：map（键 exact `provider/model` / glob / \"*\"）→ 同形部分覆盖（enabled/hard/soft/softBounds/probe）。匹配：exact > glob（字面量更长优先，并列 key 字典序最小）> \"*\" > defaults。",
	"- 校验：context 非对象或任一字段非法（enabled 非 bool；usageRatio 非 (0,1]；uHard 非 \"auto\" 或非 (0,1] 数；softBounds.uHard 非 [0<lo≤hi≤1]；saturationCooldownRounds 非非负整数）⇒ 整块拒收回退内置默认 + 一行痕；未知键忽略；缺文件/缺段 ⇒ 默认。",
	"- 模型键 = {provider}/{id}（宿主 ctx.model；缺失 ⇒ 只用 defaults + \"*\"，不得猜）。无任何 budget/price 旋钮；enabled:false 只停容量通道资格，recall/badness 资格照旧。",
	"【W2 容量通道资格 waterline】",
	"- EscalationSource 增 \"waterline_hard\" | \"waterline_soft\"（src/ops/escalation-gate.ts）。",
	"- turn_start（带 ctx.getContextUsage() 与 ctx.model 信息）：u = usedTokens / contextWindow（tokens === null ⇒ 不判）；config.enabled === false ⇒ 不判。",
	"  · hard：u ≥ hard.usageRatio ⇒ 资格 source waterline_hard。",
	"  · soft：有效 uHard（config 数字=pinned；\"auto\"=按 W3 取 learned knee 并裁剪 softBounds；无 learned=unknown 不判）；u ≥ 有效 uHard ⇒ 资格 source waterline_soft。",
	"  · 幂等：已有 open 资格信号（recall_mismatch 或 escalation_request）⇒ 不重复登记；否则 requestEscalation({source})。只登记资格，不写档位；门控/唯一编排/逐格/冷却/消费语义全部复用现有（不改 #57/#54 逻辑）。",
	"【W3 knee 指纹 per model】",
	"- hazard_knee 主键改 model:{provider}/{id}：新 knee 更新写 model scope；读取回退链：model 键 → legacy win:{contextWindow} → FixedKnee(0.25/0.40)；旧行保留不删。",
	"- risk_curve 模型层保持 win:<window> 不变（本轮不动聚合/迁移）。",
	"- ctx.model provider/id 传入 hazard/attention 接线；ctx.model 缺失 ⇒ 退回 legacy win 键（不得猜）。",
	"【W4 饱和探针降频】",
	"- 探针答对（accepted / outcome ok）且 p ≥ 1（饱和）⇒ 置 probe_cycles.cooldown_rounds_left = max(现有, config.probe.saturationCooldownRounds)（默认 3）；冷却期内不发 D 块（走现有 askAllowed/cooldown 机制）；非饱和行为不变；unfilled/stale 冷却语义不动。",
	"【W5 状态/理由/文档】",
	"- escalation_request evidence 闭集 = repair_gate | cap_channel | waterline_hard | waterline_soft。",
	"- /bookmark-status 新增字段（字段化书面语，沿用现有格式）：占用 u（u / 硬红线 / 软膝线 / 先验来源 config|learned|win|default）、最近资格（最近一条 escalation_request 的 evidence；无 ⇒ 无）。",
	"- docs/agents/bookmark.md 新增「上下文治理（容量通道）」节：三表一句 + 资格来源闭集表 + 先验 JSON 形状/匹配优先级/校验回退 + 未知≠0 + 探针饱和冷却 + 不做预算旋钮。SKILL 如涉及一句同步。",
	"- 守卫：文档锚点 + EscalationSource 闭集 ↔ 文档/状态双向对账。",
	"【W6 测试守卫（红→绿 + 变异反证；既有断言保留/加强）】",
	"- 配置：默认值 / exact>glob>*>defaults / 整块拒收 / 未知键忽略 / enabled=false 只停容量通道 / 缺模型键走 defaults。",
	"- waterline：u≥hard → 一条 waterline_hard；重复 turn_start 不重复（有 open 资格时跳过）；consume 后可再登记；soft pinned/learned/unknown；tokens null 不判。",
	"- knee：model 键写读 / 回退 win / 缺 model 回退 win / default。",
	"- 探针冷却：饱和答对后 N 轮不再 due；恢复后正常；非饱和不变。",
	"- status/文档锚点/闭集对账。变异：去掉幂等 / 阈值比较反向 / 回退链错序 / cooldown 不生效 ⇒ 对应断言精准红，原子还原。",
	"- 回放：19 会话 / 01a28e56 夹具不引入新误压（usage 缺失/不触线路径不触发）；npm run gate EXIT=0（记例数）。",
].join("\n");

const REVIEW_BRIEF = [
	"独立只读评审 pi-bookmark#73（上下文治理容量通道；worktree /mnt/tmp/lanes/pi-bookmark-73，分支 ticket-73-context，基线 main=deac284）。有 shell 可自跑 npm run gate 复核；无 shell 静态读。",
	"对照工单正文（+ #72 评论 #14293 D1–D6）逐项核验：",
	"1) W1 配置：默认值；context.models exact>glob>\"*\">defaults；非法整块拒收回退默认+痕；未知键忽略；enabled=false 只停容量通道；无 budget/price 旋钮；模型键 ctx.model 缺失只用 defaults。",
	"2) W2 waterline：EscalationSource 加 waterline_hard/waterline_soft；turn_start u=used/window；hard/soft 判定与 pinned/learned/unknown；幂等（有 open 资格时不重复）；只登记资格不写档位；未改 #54/#57 逻辑。",
	"3) W3 knee：model:{provider}/{id} 主键 + 回退 win → FixedKnee；旧行保留；risk_curve 模型层未动；ctx.model 缺失回退 win。",
	"4) W4 探针冷却：饱和(p≥1)+答对 ⇒ cooldown=max(现有,N)；冷却期不发 D 块；非饱和/既有冷却语义不变。",
	"5) W5：EscalationSource 闭集 4 值；/bookmark-status 新字段；docs 新节逐字；闭集/文档锚点守卫。",
	"6) W6：测试覆盖与变异反证真实；既有断言未削弱；回放不引入误压；gate 全绿。",
	"只读，勿改文件。输出明确 VERDICT: PASS 或 VERDICT: FAIL（FAIL 附 blocker 清单 + 文件:行号 + 修法）；附 findings（watch 级）。",
].join("\n");

const REPAIR_LEAD =
	"按上一轮 reviewer 缺陷清单逐条修（只改本 worktree /mnt/tmp/lanes/pi-bookmark-73），仍按 pi-bookmark#73 施工稿口径，不得自拟；修完报告改动文件并复跑 npm run gate。";

const timeline = [];
const implKey = `impl-${runTag}`;
const impl = await runs.run(implKey, {
	key: implKey,
	label: "上下文治理容量通道首轮施工",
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
