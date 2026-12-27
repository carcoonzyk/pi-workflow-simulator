// pi-inject#68 文档收口 · 离线循环施工工作流
//
//   impl-1（worker，laneCwd）：按票面方案落盘 README 重组 + docs 对齐 + docs-sync 守卫
//   ──▶ review-N（reviewer，laneCwd）：对抗评审；VERDICT: PASS 即收口
//   ──▶ FAIL：repair-N（worker，laneCwd，带上一轮 reviewer 缺陷清单原文）──▶ 再 review
//
// args: { runTag, laneCwd, ticketRef, rounds }
// 不变量：impl/repair 非 ok 即停；review 必须显式 VERDICT: PASS；不越界写、不 push。

const runTag = String((args && args.runTag) || "pb68");
const laneCwd = String((args && args.laneCwd) || "");
const ticketRef = String((args && args.ticketRef) || "pi-inject#68");
const rounds = Number((args && args.rounds) || 2);

const IMPL_BRIEF = [
	"目标：按 pi-inject#68 落稿方案完成文档收口（docs-only；不改业务行为）。",
	"工作目录 /mnt/tmp/lanes/pi-inject-68（worktree，分支 ticket-68-docs，基线 main=328c1bc）。若你有 shell：先 npm ci，完成改文后跑 npm run gate 并据此修格式/链接；若你只有 read/write：如实报告未跑门禁，由宿主统一跑 npm run gate 与 commit。不要 push，不要改主树，不要自拟票面之外的口径。",
	"",
	"【1. README 收敛为人向（目标 ≤90 行）】重写 README.md，六段：",
	"1) 一句话定位（append-only 注入平台 + globalThis.__piInject 桥）；",
	"2) 安装与启用：pi 扩展装载（packages 列表/本地路径）；required peer pi-log-hub >=0.1.0 <0.2.0；peer 窗口 pi-coding-agent / pi-tui >=0.99.2 <2.0.0（引 package.json）；npm install + npm run build；",
	"3) 配置：~/.pi/agent/pi-inject.json 字段简表（budgetMaxTokens / defaultTtl / pluginQuotas / display / previewMaxLines / expandedMaxLines）＋环境变量（PI_INJECT_CONFIG_PATH / PI_INJECT_DISPLAY / PI_INJECT_PREVIEW_MAX_LINES / PI_INJECT_EXPANDED_MAX_LINES）＋明写「无 wake 配置段」；",
	"4) 消费方用法：inject 请求字段简表（plugin/kind/content/severity/priority/ttl/dedupeKey/budgetTokens/summary/wake/onReceipt/sessionId）与返回值 {queued, woke, deliveryId?}，最小示例（wake、onReceipt 各一行注释），可见时机一句（自下一个 turn_start 写腿起、同请求可见）；",
	"5) 文档导航：docs/agents/inject.md、docs/DESIGN.md、CHANGELOG.md、scripts/smoke54/README.md；",
	"6) 开发：npm run gate 一行（七步）＋一句指向 docs 的独立入口/宿主自证/实测边界说明。",
	"原 README 的 AI 向长段原文迁入 docs（信息不丢）：C6 细节 → docs/DESIGN.md 新增小节；宿主红线自证 → docs/agents/inject.md 新增小节；活体探针 → docs/agents/inject.md；实测边界/A1 审计长段 → docs/DESIGN.md §2。",
	"",
	"【2. docs 事实对齐】逐条改：",
	"- deliveryId：README / docs/agents/inject.md / docs/DESIGN.md 统一为「每次 inject() 调用推进递增序号（入口校验拒绝的请求也消耗序号）；仅准入且携带 onReceipt 时 outcome 追加 deliveryId」；src/types.ts:92/160 注释同步（纯注释，无行为改动）。",
	"- wake 判据：三处统一改为「本条请求条目可渲染（与 collapse 准入同源：ttl>0 ∧ 未超 budgetTokens/全局预算 ∧ 配额内或已触发饥饿破解 skips≥8），判定发生在 inject()」；补「响铃不保证当轮必有落盘：全局预算被其它条目占满时仍可能响铃，条目按既有语义留队」。",
	"- 降级与拒绝：inject.md 约定 + DESIGN §2.1/2.2 各补：wake 非布尔 → 回退 false + diag；onReceipt 非函数 → 忽略 + diag；入口校验拒绝 → queued:false / woke:false，不发回执。",
	"- superseded 边界：补「只覆盖未渲染旧条目；已渲染已投递不补发」。",
	"- DESIGN：§2.1 InjectOutcome 补「#66 起：携带 onReceipt 且准入 → {queued, woke, deliveryId}」；§2.2 伪码改 inject({ ...req, onReceipt })；§2 拓扑图与 §6.2 L3 补 wake/回执与守卫锚点（tests/wake.guard.test.ts W1–W10；tests/receipt.guard.test.ts R1–R6；tests/receipt-isolation.guard.test.ts R7–R9；tests/registry.test.ts LRU 用例 session-evicted）。",
	"- CHANGELOG：Unreleased 补 #60（severity 白名单单一事实源，合法 info 零 diag）与 #62（entry-renderer.render 适配 pi-tui 1.6.0 readonly string[]，对外 string[] 契约不变；package-lock 钉 1.6.0）。",
	"",
	"【3. 风格与守卫】",
	"- 简洁书面用语；README 不放 AI 深水细节；代码字面量用行内代码。",
	"- 新增 tests/docs-sync.guard.test.ts（与仓库现有 tests/*.test.ts 同风格；纯静态 readFileSync，不依赖宿主）：",
	"  a) DELIVERY_DROP_REASONS 六个 value 全部出现在 README / docs/agents/inject.md / docs/DESIGN.md；",
	"  b) README 含「安装」「配置」「文档导航」章节且引用 docs/agents/inject.md、docs/DESIGN.md、CHANGELOG.md；",
	"  c) 三份文档含新口径锚点句（deliveryId 分配口径、wake 判据、非法降级），旧口径句（「本次 tick 有可渲染条目」「每个准入请求分配递增 deliveryId」）不再出现；",
	"  d) docs/DESIGN.md 点名三份守卫测试路径（wake.guard.test.ts / receipt.guard.test.ts / receipt-isolation.guard.test.ts）。",
	"注意：相对链接不得断（npm run check 含 scripts/check-md-links.mjs）；不得改 src 行为（仅 types.ts 注释允许）。完成后报告改动文件清单与自检要点。",
].join("\n");

const REVIEW_BRIEF = [
	"独立只读评审 pi-inject#68 文档收口（worktree /mnt/tmp/lanes/pi-inject-68，分支 ticket-68-docs，基线 main=328c1bc）。若你有 shell 可跑 npm run gate 复核；无 shell 按静态读文件评审。",
	"对照票面方案核验：",
	"1) README 是否收敛为人向六段（定位/安装与启用/配置/消费方用法/文档导航/开发）且 ≤90 行左右；原 AI 向长段是否迁入 docs 且不丢信息；",
	"2) docs 三份是否与代码事实一致：deliveryId 分配口径、wake 判据（isRenderable 本条请求 + 不保证落盘）、非法降级与入口拒绝、superseded 边界、DESIGN §2.1/2.2/拓扑/§6.2、CHANGELOG #60/#62；不得有旧口径句残留；",
	"3) tests/docs-sync.guard.test.ts 是否覆盖 a–d 且断言非恒真（旧口径句写回应红）；",
	"4) 有无越界改 src 行为、断链、自相矛盾；事实须与 src/registry.ts、src/wake.ts、src/types.ts、src/context-handler.ts 核对。",
	"只读，勿改文件。输出明确 VERDICT: PASS 或 VERDICT: FAIL（FAIL 附 blocker 清单+文件:行号+修法）；并附 findings（watch 级）。",
].join("\n");

const REPAIR_LEAD =
	"按上一轮 reviewer 缺陷清单逐条修（只改本 worktree /mnt/tmp/lanes/pi-inject-68），仍按 pi-inject#68 方案口径，不得自拟或扩写；修完报告改动文件清单与复核要点（有 shell 跑 npm run gate）。";

const timeline = [];
const implKey = `impl-${runTag}`;
const impl = await runs.run(implKey, {
	key: implKey,
	label: "文档收口首轮施工",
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
