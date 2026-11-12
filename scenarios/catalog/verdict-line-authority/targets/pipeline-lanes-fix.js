// ── prelude/delivery.js ── 交付硬约束（commit）的唯一措辞来源
// 依赖：无（纯常量）。由 @uses 顺序保证可用性。
//
// 为什么单独一片段：五个载体的 worker 提示词都要挂这句话（#10 重开①）。此前它住在
// lib/lane.js 里并由 `criteria.length > 0` 门控 —— 调用方给不给 reviewCriteria 决定
// 「必须 commit」在不在提示词里。这是**隐式开关**：无 ADR、无断言、无调用点可见性。
// 实证：#9/#10/#18 三次 worker 交付写了「工作区未提交，交由父级收口」，因为调用方没传
// criteria，规则根本没生效 —— 宿主手动 `git status` 才抓到。
//
// 现在的契约（ADR-019）：
//   ① 措辞只有这一份；载体只决定「挂在哪几个 worker run 上」，不再决定「挂不挂」。
//   ② `DELIVERY_ANCHOR` 是**机器判定用语**：test/delivery-guard.mjs 按它做全域扫描
//      （所有 flow × 所有场景 × 每一个 worker run），锚点消失即红，且点名叫哪个 run。
//   ③ 纯只读角色（reviewer / oracle / scout / research / audit）永不挂 —— 那会把它们
//      变成第二个写者（test/writer-guard.mjs 的 W2 会点名）。

/** 交付硬约束的机器锚点：规则在不在，按这个词判定，不看散文。两份规则文本都由它派生 ——
 *  改措辞必须改这里一处，而 test/delivery-guard.mjs 用的是**测试侧**的同名字面量作参照，
 *  所以「把锚点改弱」会先被它自己抓到（自证清白是禁区）。 */
const DELIVERY_ANCHOR = "必须 git commit";

/** 单 run 形态（载体 2 基座族 / 载体 1/4/5 的普通 worker run）。 */
const DELIVERY_RULE = [
  "",
  `【交付硬约束】完成改动后**${DELIVERY_ANCHOR}**（不要 push）。`,
  "报告 YAML 头必须带 `commit: <短哈希>`；结束时装 `git status --porcelain` 必须为空。",
  "改动只在工作树、没有进 HEAD ⇒ 视为未交付（下游会直接失去这份成果）。",
].join("\n");

/** 多段形态（载体 2 的 segments[]：逐段 commit，失败只损失当前段）。 */
const SEGMENT_DELIVERY_RULE = [
  "",
  `【交付硬约束】本段完成后**${DELIVERY_ANCHOR}**（不要 push），提交信息要能看出是哪一个段。`,
  "报告 YAML 头必须带 `commit: <短哈希>`；段结束时 `git status --porcelain` 必须为空。",
  "改动只在工作树、没有进 HEAD ⇒ 视为本段未交付。",
].join("\n");


// ── prelude/verdict.js ── 裁决解析（PASS_RE 8 处 + passRe 8 处 + FAIL_RE 4 处 + failRe 8 处，实现完全同源）
// 判定语义不是"检测到 PASS"，而是 `PASS && !FAIL` —— 双裁决必须视为未通过（见负控）。

const PASS_RE = /VERDICT\s*[:：]\s*(?:\*\*|__|`)?\s*PASS/i;
const FAIL_RE = /VERDICT\s*[:：]\s*(?:\*\*|__|`)?\s*FAIL/i;
/**
 * Authored counterfactual (pi-workflow-simulator#28 / subagent-workflows#42):
 * the verdict is the first standalone `VERDICT:` line, never a mention in prose.
 * Two disagreeing verdict lines are a conflict and no line at all is missing;
 * both fail closed. Upstream still ships the full-text scan (#42 open).
 */
function verdictLineOf(text) {
	const found = [];
	const lines = String(text == null ? "" : text).split(/\r?\n/);
	for (let i = 0; i < lines.length; i += 1) {
		const m = /^[\s#>*_`-]*VERDICT\s*[:：]\s*(?:\*\*|__|`)?\s*(PASS|FAIL)\b/i.exec(lines[i]);
		if (m) found.push(m[1].toUpperCase());
	}
	if (found.length === 0) return "MISSING";
	for (let i = 1; i < found.length; i += 1) if (found[i] !== found[0]) return "CONFLICT";
	return found[0];
}


// ── prelude/text.js ── 文本裁剪（9/28 个脚本自带同实现）

const clip = (s, n) => {
	const t = s == null ? "" : String(s);
	return t.length > n ? t.slice(0, n) + " …[truncated]" : t;
};


// ── prelude/retry.js ── 瞬时失败重试（6/28 个脚本自带；key 必须变，否则命中 receipt 缓存）
// tries 必须显式传入：prelude 不得依赖 args（这是唯一一处"净化税"）。

function retryRun(key, opts, tries) {
	const max = tries >= 1 ? tries : 2;
	let n = 0;
	function attempt() {
		n += 1;
		// 同一 key 会命中 receipt 缓存，故重试必须换 key。
		return runs.run(n === 1 ? key : `${key}-r${n}`, opts).then((r) => {
			if (r && r.ok) return r;
			if (n >= max) return r;
			return attempt();
		});
	}
	return attempt();
}


// @uses: delivery, verdict, text, retry
// ── body/pipeline-lanes.js ── 载体 1（T1）：无屏障 lane 流水线（ADR-009 第 1/3 条）
//
// 吸收的两个源：
//   pipeline-lanes.js   一 lane 一票，worker→reviewer 无屏障，lane 之间完全并行
//   aether-336-wave.js  一 lane 多票串行（`tickets[]`），lane 末尾统一审查一次
//
// ── 为什么从 `runs.lanes` 改写为 `runs.run` + `Promise.all`（而**不是** `runs.all`）
//   1) lanes 的 stage 是**纯静态 JSON**，跨段只有 `resume:"previous"`，没有把上游
//      outputPath 插值进 task 的通道（ADR-009 第 3 条 / 上游 workflow-resources.ts）。
//      于是「lane 内多票串行 + 收尾一次审查」只能靠 stage 数组硬拼，并且 lane 之间的
//      **落定次序对脚本完全不可见** —— 无屏障语义因此不可断言。
//   2) 换成 runs.run 之后，每个 run 的结果是普通对象，「谁先落定」在控制流里可见。
//      这是无屏障语义能被机器守住的前提（见 test/scn-pipeline-lanes.mjs 的 S2/S3）。
//   3) 汇合用 Promise.all 而不是 runs.all：把已经 launch 的 promise 交给 runs.all 是
//      permissive 形态（批次指纹与分组全丢，且子失败在边界上抛），而这里需要的恰恰是
//      **逐 lane 隔离失败** —— 一个 lane 失败不得让别的 lane 的结果看不见。
//
// ── 无屏障（本载体的唯一不变式）
//   worker 一落定，**立刻**起本 lane 的 reviewer；lane 之间只在最后汇合一次。
//   任何「先 await 全部 worker、再起 reviewer」的写法都是两阶段屏障（= multi-lane 语义），
//   并且会在 S2（落定次序倒转）与 S3（区间交叠）两条场景上同时爆红。
//
// ── 子键命名
//   单票 lane 沿用 runs.lanes 生成的 `<lane>.<stage>`（a.worker / a.reviewer）：
//   退役旧原语后 receipt 与续跑缓存不断链。多票 lane 用 a.worker-1..N（票序即执行序）。
//   施工提示词 = 调用方的 task + 交付硬约束（ADR-019）。**只追加在 worker 侧**：
//   reviewer 的任务由 defaultReviewTask 生成，不引用 DELIVERY_RULE。
//   （历史注释担心「新增交付约束会让 reviewer 被动获得施工指令」—— 那是把规则挂在
//    lane 级 task 上才会发生；挂在 step 的派活点上就不会：多票 lane 的 reviewer 拿到的是
//    票面任务摘要，不是 worker 提示词。）
//
// args（两层，ADR-008 第 3 条；两层各自 ≤16 键）；`tickets[]` 优先于 `task`
// （两者同时给时以 tickets 为准 —— 多票是单票的扩展，不是另一种模式）：
//   args.session  = { mapRef?, retries? }                                  （2 键）
//   args.lanes[]  = { id, cwd, task | tickets[{label?,task,ticket?}],
//                     ticket?, gateCmd?, reviewTask? }
//   args.reviewAgent（顶层，默认 "reviewer"；read-only 角色）

const S = args.session && typeof args.session === "object" ? args.session : {};
const mapRef = S.mapRef ? String(S.mapRef) : "";
const tries = Math.max(Number(S.retries) || 1, 1);
const reviewAgent = args.reviewAgent ? String(args.reviewAgent) : "reviewer";
const laneSpecs = Array.isArray(args.lanes) ? args.lanes : [];

// 拒绝契约与两个吸收源逐字节同形（金标 L1/L2 直接钉这条：拒绝文案不许漂移）
if (laneSpecs.length === 0) {
	return { ok: false, error: "args.lanes 必须为包含至少一个 Lane 对象的非空数组" };
}

const lanes = [];
const ids = [];
for (let i = 0; i < laneSpecs.length; i += 1) {
	const raw = laneSpecs[i] && typeof laneSpecs[i] === "object" ? laneSpecs[i] : {};
	const id = raw.id ? String(raw.id) : "";
	const cwd = raw.cwd ? String(raw.cwd) : "";
	if (!id) return { ok: false, error: `args.lanes[${i}].id 必填（用作 run key 前缀，如 a.worker）` };
	if (ids.indexOf(id) >= 0) return { ok: false, error: `args.lanes 里 lane id "${id}" 重复（run key 会撞车）` };
	ids.push(id);
	if (!cwd) return { ok: false, error: `args.lanes[${i}].cwd 必填（每 lane 一个独立 worktree：单写者不变式）` };
	const task = raw.task ? String(raw.task) : "";
	const tickets = Array.isArray(raw.tickets) ? raw.tickets.filter((t) => t && String(t.task || "").trim() !== "") : [];
	if (tickets.length === 0 && task === "") {
		return { ok: false, error: `args.lanes[${i}] 需要 task（单票）或非空 tickets[]（Lane 内多票串行）` };
	}
	const steps = tickets.length > 0
		? tickets.map((t, k) => ({
				key: `${id}.worker-${k + 1}`,
				label: t.label ? String(t.label) : `${id} 第 ${k + 1} 票`,
				task: String(t.task),
				ticket: t.ticket ? String(t.ticket) : "",
			}))
		: [{ key: `${id}.worker`, label: `${id} 施工`, task: task, ticket: raw.ticket ? String(raw.ticket) : "" }];
	lanes.push({
		id: id,
		cwd: cwd,
		steps: steps,
		ticket: raw.ticket ? String(raw.ticket) : "",
		gateCmd: raw.gateCmd ? String(raw.gateCmd) : "",
		reviewTask: raw.reviewTask ? String(raw.reviewTask) : "",
	});
}

const laneIds = lanes.map((lane) => lane.id);
/**
 * worker 段已落定的 lane（数组而非对象：lane id 是调用方数据，不能拿它当对象键去撞原型）。
 * 这是 peer 判定「仍在飞行」的**唯一**数据源 —— 屏障变异体必然在这里露馅：
 * 屏障下所有标记会在起第一个 reviewer 之前就全置位，于是所有 peer 集合都变成空数组。
 */
const done = [];

/** 此刻仍在飞行中的 peer worker（本 lane 之外、worker 段尚未落定者）。 */
function peersInFlight(id) {
	return laneIds.filter((other) => other !== id && done.indexOf(other) < 0);
}

function ticketsOf(lane) {
	const out = [];
	if (lane.ticket) out.push(lane.ticket);
	for (let i = 0; i < lane.steps.length; i += 1) {
		const t = lane.steps[i].ticket;
		if (t && out.indexOf(t) < 0) out.push(t);
	}
	return out;
}

/** 默认审查提示词：pipeline-lanes 的 5 条 + aether-336-wave 的逐票结论/变异反证/既有失败区分。 */
function defaultReviewTask(lane) {
	const tickets = ticketsOf(lane);
	const stepLines = lane.steps.map((s, i) => `   ${i + 1}) ${s.label}`).join("\n");
	const ticketLine = tickets.length > 0
		? `   - 工单（必须一手直读其全文与全部评论，禁止二手转述）: ${tickets.join(" / ")}`
		: "   - 工单：票号在本 Lane 的任务文本里，按它定位（禁止二手转述）";
	const gateLine = lane.gateCmd ? `\`${lane.gateCmd}\`` : "该仓既定的门禁命令";
	return [
		`请对 Lane ${lane.id} 的全部改动做对抗性审查，**逐票独立下结论**（本 Lane 共 ${lane.steps.length} 票）：`,
		stepLines,
		"",
		"硬性要求：",
		"1. 取证优先级：工单 → worktree 里的实现 → 交付凭证（context.md）。禁止采信宿主或其它 agent 的转述。",
		ticketLine,
		"2. 用 git log / git diff 核对实际改动与工单规格是否一致：指出偏离、遗漏、越权改动。",
		"3. 核查测试真实性与断言深度：断言是否语义级、是否被放宽或退化成痕迹断言（仅 contains / 仅 is_err / 仅日志）。",
		"4. 逐条复核 Worker 声称的「变异反证」是否真的成立 —— 能编译的破坏是否精准红在它声称的那一行；只凭日志声称不算。",
		`5. 亲自跑门禁 ${gateLine}（不要只采信 Worker 的日志），并且必须区分「本票新增失败」与「仓库既有失败」：既有失败要能指到具体用例名，不得用笼统的非零退出码判红或判绿。`,
		"6. 结论首行必须是 `VERDICT: PASS` 或 `VERDICT: FAIL`；FAIL 需列出阻断项清单与修复处方（文件:行 + 期望行为）。",
		mapRef ? `本 Lane 所属地图: ${mapRef}（判据与拓扑在那儿，别只看本票）。` : "",
	].filter((line) => line !== "").join("\n");
}

/**
 * 本 lane 的 worker 段：多票**严格串行**（前一张失败即停，不再往下派）。
 * 返回的 acc 形状：{ lane, workers[], failed }, 与 lane 的胜负无关地总是 resolve。
 */
function workerStep(lane) {
	let chain = Promise.resolve({ lane: lane, workers: [], failed: null });
	lane.steps.forEach((step) => {
		chain = chain.then((acc) => {
			if (acc.failed) return acc;
			return retryRun(step.key, { label: step.label, agent: "worker", cwd: lane.cwd, task: `${step.task}${DELIVERY_RULE}` }, tries).then(
				(r) => {
					acc.workers.push({
						key: step.key,
						label: step.label,
						ok: Boolean(r && r.ok),
						runId: r && r.runId ? String(r.runId) : null,
						outputPath: r && r.outputPath ? String(r.outputPath) : null,
						report: clip(r && r.output, 800),
					});
					if (!r || !r.ok) acc.failed = { key: step.key, error: String((r && r.error) || "worker run failed") };
					return acc;
				},
				(e) => {
					acc.failed = { key: step.key, error: String((e && e.message) || e) };
					return acc;
				},
			);
		});
	});
	// 落定标记挂在**这条链本身**上（不是挂到调用点的合成链上）：谁来 await 都不改变语义。
	chain.then(
		() => { done.push(lane.id); },
		() => { done.push(lane.id); },
	);
	return chain;
}

/** 本 lane 的审查段：worker 段失败则整 lane 失败且**不起 reviewer**（省预算 + 隔离）。 */
function reviewStep(lane, w) {
	if (w.failed) {
		return {
			id: lane.id,
			cwd: lane.cwd,
			ok: false,
			verdict: "WORKER_FAILED",
			failedStage: w.failed.key,
			error: w.failed.error,
			peerWorkersInFlightAtReview: null,
			workers: w.workers,
			review: null,
		};
	}
	// 采样必须在 launch **之前**：这是「无屏障」的因果取证点（屏障实现下这里必为空数组）。
	const peers = peersInFlight(lane.id);
	const key = `${lane.id}.reviewer`;
	const label = `${lane.id} 对抗审查`;
	return retryRun(key, { label: label, agent: reviewAgent, cwd: lane.cwd, task: lane.reviewTask || defaultReviewTask(lane) }, tries).then(
		(rv) => {
			const text = String((rv && rv.output) || "");
			// 判定不是「检测到 PASS」，而是 PASS 且无 FAIL 反证：双裁决视为未通过。
			const passed = verdictLineOf(text) === "PASS";
			const runOk = Boolean(rv && rv.ok);
			return {
				id: lane.id,
				cwd: lane.cwd,
				ok: runOk && passed,
				verdict: runOk ? (passed ? "PASS" : "FAIL_OR_MISSING") : "REVIEW_ERROR",
				failedStage: passed && runOk ? null : key,
				error: passed && runOk
					? null
					: runOk
						? "VERDICT 缺失，或同时出现 PASS 与 FAIL（双裁决）"
						: String((rv && rv.error) || "review run failed"),
				peerWorkersInFlightAtReview: peers,
				workers: w.workers,
				review: {
					key: key,
					label: label,
					ok: runOk,
					runId: rv && rv.runId ? String(rv.runId) : null,
					outputPath: rv && rv.outputPath ? String(rv.outputPath) : null,
					report: clip(text, 1500),
				},
			};
		},
		(e) => ({
			id: lane.id,
			cwd: lane.cwd,
			ok: false,
			verdict: "REVIEW_ERROR",
			failedStage: key,
			error: String((e && e.message) || e),
			peerWorkersInFlightAtReview: peers,
			workers: w.workers,
			review: null,
		}),
	);
}

/** 一条 lane = 一条链：worker 一落定就起本 lane 的 reviewer（无屏障的全部秘密就在这四行）。 */
function laneChain(lane) {
	const w = workerStep(lane);
	return w.then((wr) => reviewStep(lane, wr));
}

const chains = lanes.map((lane) => laneChain(lane));
const board = await Promise.all(chains);

let passedLanes = 0;
for (let i = 0; i < board.length; i += 1) {
	if (board[i].ok) passedLanes += 1;
}

return {
	ok: passedLanes === board.length,
	totalLanes: board.length,
	passedLanes: passedLanes,
	allPassed: passedLanes === board.length,
	lanes: board,
};

