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


// ── prelude/markers.js ──
// 行锚定标记匹配。**两个指示器，不能合一个**（ADR-007）：
//   契约（4 个 prep 提示词都写了）：标记独立成行、不加 `#`/`-`/`*` 装饰。
//   现实：delegate 常把标记写成 Markdown 标题，所以"开闸"类必须容错。
// 风险方向不同，误判代价不对称：
//   gateOpen 误判通过 = 多做一次（可恢复）
//   doneMark 误判通过 = 少做一次（静默漏工）
// 因此：gateOpen 宽容 Markdown 前缀；doneMark 严格要求独立成行。

const GATE_ANCHOR = "^[\\s#>*_`-]*";
const DONE_ANCHOR = "^[\\s]*";

/** 开闸类标记（PREP_OK / MERGE_OK…）：容忍行首 Markdown 装饰。 */
const gateOpen = (txt, word) => new RegExp(GATE_ANCHOR + word + "[ \\t]*$", "m").test(txt);

/** 跳过类标记（WAVE0_DONE / MERGED / INTEGRATED…）：必须独立成行，装饰一律不认。 */
const doneMark = (txt, word) => new RegExp(DONE_ANCHOR + word + "[ \\t]*$", "m").test(txt);

/** 证据行（WAVE0_EVIDENCE <commit>）：与 doneMark 配对，双条件才算完成。 */
const hasEvidence = (txt, word) => new RegExp("^\\s*" + word + "_EVIDENCE\\s+\\S+", "m").test(txt);

const marks = (txt, re) => {
	const out = [];
	const g = new RegExp(re.source, "gm");
	let m = g.exec(txt);
	while (m) {
		out.push(m[1]);
		m = g.exec(txt);
	}
	return out;
};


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


// ── prelude/prompts.js ── 施工/审查提示词构造 + 单票闭环（3/28 个脚本同形）
// 依赖：clip（text）、PASS_RE（regex）、retryRun（retry）、DELIVERY_RULE（delivery）—— 由 manifest 保证拼接顺序。
//
// 交付硬约束在这里**无条件**挂到 worker 侧（ADR-019）：本片段被载体 5 的 lane / Wave0 /
// integrate 三类 worker run 共用，它们都是写者，而它们的成果全靠在分支上的提交交给下游。
// 纯只读角色（reviewer）不挂 —— reviewTaskFor 不引用 DELIVERY_RULE 就是这条边界的实现。
const workerTaskFor = (task, round, lastReview) =>
	round === 1
		? `${task}${DELIVERY_RULE}`
		: [
				`这是第 ${round} 轮打回修复。先读上一轮裁决与缺陷清单，做手术式修复，不要从零重做。`,
				"---",
				"【上一轮 Reviewer 裁决】",
				lastReview,
				"---",
				"【原始任务】",
				`${task}${DELIVERY_RULE}`,
		  ].join("\n");

// 只传报告全文，不传任何"默认文件名"。
// 教训：曾用 `reportPath || "context.md"` 兜底，而输出目录里 context.md 属于
// 波次准备者（delegate），reviewer 于是读到了一份与施工无关的报告。
// 结论：路径要么由调用方确知，要么就根本不要给 —— 让证据来自内联全文与 git/工单。
const reviewTaskFor = (report, task) =>
	[
		"对本次交付做对抗性审查，首行给出裁决。",
		"",
		"• 施工报告（内联全文，可能被截断）:",
		clip(report, 6000),
		"",
		"• 取证优先级：下面这份内联全文 → 工单正文与全部评论（一手直读）→ git log/diff/门禁实测。",
		"  **不要假定任何默认文件名**（如 context.md），那可能是别的阶段的产物。",
		"  若你确实需要读某个文件而路径不明，先在 run 产物目录按时间戳找，并在裁决里写明你实际读了哪个文件。",
		"---",
		"原始任务意图（判断是否偏离）:",
		task,
	].join("\n");

function oneRound(prefix, cwd, task, round, lastReview, tries) {
	return retryRun(`${prefix}-worker-r${round}`, {
		label: `${prefix} Worker R${round}`,
		agent: "worker",
		cwd,
		task: workerTaskFor(task, round, lastReview),
	}, tries)
		.then((w) => {
			if (!w || !w.ok) {
				return {
					ok: false,
					stage: "worker",
					round,
					error: w ? w.error : "worker run failed",
					review: clip(w && w.output, 2000),
				};
			}
			return retryRun(`${prefix}-reviewer-r${round}`, {
				label: `${prefix} Reviewer R${round}`,
				agent: "reviewer",
				cwd,
				task: reviewTaskFor(w.output, task),
			}, tries).then((rv) => {
				const review = rv && rv.output ? String(rv.output) : "";
				return {
					ok: PASS_RE.test(review),
					stage: "review",
					round,
					workerPath: w.outputPath || "",
					workerReport: clip(w.output, 2500),
					review,
				};
			});
		});
}

function loop(prefix, cwd, task, rounds, round, lastReview, tries) {
	return oneRound(prefix, cwd, task, round, lastReview, tries).then((r) => {
		if (r.ok) {
			return {
				ok: true,
				round: r.round,
				outputPath: r.workerPath,
				workerReport: r.workerReport,
				reviewReport: clip(r.review, 2500),
			};
		}
		if (r.stage === "worker") return r;
		if (round >= rounds) {
			return {
				ok: false,
				stage: "review",
				round,
				verdict: "MAX_ROUNDS_EXHAUSTED",
				reviewReport: clip(r.review, 4000),
			};
		}
		return loop(prefix, cwd, task, rounds, round + 1, r.review, tries);
	});
}


// @uses: delivery, verdict, markers, text, retry, prompts
// ── body/wave-gate.js ── 载体 5：波次闸门（T10：onedev-wave / aether-ag-waves / pvault-wave-gate 并成一份）
//
// 拓扑（并行单位是 lane，不是 stage；没有「全部 worker 结束才开 reviewer」的屏障）：
//   baseline(delegate)  波前基线：记录既有失败，后段据此区分「本波引入」与「本来就红」
//   prep(delegate)      仓库即检查点：按 git 事实打标记（MERGED / WAVE0_DONE / INTEGRATED）+ 幂等重建 worktree
//   Wave0(串行闸门)     单票闭环；不过就**不切 lane、不产生任何 lane 分支**（pvault-wave-gate 契约）
//   ├─ lane A/B/C       各自 worker↔reviewer 私有闭环（runs.all 并发；retryRun 换 key 重试）
//   integrate(闭环)     唯一写者合流 + 波级门禁 + 集成分支内独立审查
//   audit / wave-repair 波末偏离审计（可选段）+ 有界修复环（≤ args.waveRepairRounds）
//   ★ args.waves 给多组 lane 时逐波串行（每波自带 prep/integrate/audit）；本波收口只看**本轮真跑的** lane，
//     prep 打了 `MERGED` 跳过的 lane 不计入分母（与单波分支同口径；原文件也是先剔除已合流再计数）
//
// 三条吸收来的硬教训（各对应一次真事故）：① 跳过类标记必须 doneMark（严格）——换成 gateOpen 会容忍
// Markdown 装饰，就是静默漏工（ADR-007）；② infra ≠ 审查失败，且「带裁决的文本永远不是 infra」——
// provider 抖动不该消耗审查轮，但把真 FAIL 判成 infra 会把修复环提前掐断（false-negative 放过真缺陷）；
// ③ 产物永不携带实例（ADR-008）——工单链接由 session.issueBase 派生、镜像由 session.container 派生，
// 不再硬编码 `.../Aether/~issues/`（忽略 ref 里的项目名）或 `localhost/pi-rust-build`。
//
// args 分两层（ADR-008 第 3 条；每层 ≤16 键，上游逐层校验）：
//   args.session = { repoCwd, mapRef, issueBase, container, retries, repairRounds }                     （6 键）
//   顶层         = { maxRounds, resumeFrom, wave0, lanes, waves, gates, baseline, integrate, audit,
//                    waveRepairRounds }                                                              （10 键）
// 段使能器（缺省 = 该段不出现，等于历史 pvault-wave-gate 的逐字节行为）：session.issueBase 追加
// `ref → <base>/<项目>/~issues/<n>`；session.container 把 `cargo …` 翻成 `BUILD_IMAGE=<img> bash
// scripts/test.sh -- …`；args.baseline{} / args.gates{} / args.waves[] / args.audit 各启用一段。
//
// 标记分两类（ADR-007）：开闸（容装饰，gateOpen）= PREP_OK / BASELINE_OK；
//   跳过（必须独立成行，doneMark）= WAVE0_DONE（+证据行）/ MERGED / INTEGRATED。
// 实现约束：不支持嵌套异步函数，全部用「普通函数返回 Promise 链」+ 顶层 await 表达。

const S = args.session && typeof args.session === "object" ? args.session : {};
const repoCwd = S.repoCwd ? String(S.repoCwd) : "";
const mapRef = S.mapRef ? String(S.mapRef) : "";
const issueBase = S.issueBase ? String(S.issueBase).replace(/\/+$/, "") : "";
const container = S.container ? String(S.container) : "";
const retries = Number(S.retries) >= 1 ? Number(S.retries) : 2;
const repairRounds = Number(S.repairRounds) > 0 ? Number(S.repairRounds) : 2;
const maxRounds = Number(args.maxRounds) > 0 ? Number(args.maxRounds) : 3;
const resumeFrom = args.resumeFrom ? String(args.resumeFrom) : "auto";
const waveRepairRounds = Math.min(Math.max(Number(args.waveRepairRounds) || 0, 0), 3);

if (!repoCwd) {
	return {
		ok: false,
		error: "args.session.repoCwd 必填（续跑检查点依赖它；ADR-008 第 3 条：会话契约住 args.session，顶层不再接受）",
	};
}

// ── 实例零硬编码：工单链接与容器命令都从 args 派生 ──────────────────────────────
// 踩过的坑：aether-ag-waves 把 issueUrl 写死成 `.../Aether/~issues/`，换项目就静默错链；
// 这里项目名一律取自 ref 自身（`proj#7` → `<base>/proj/~issues/7`），未声明 issueBase 时干脆不追加。
const ticketUrlOf = (ref) => {
	const s = String(ref || "");
	const at = s.indexOf("#");
	if (!issueBase || at <= 0 || at === s.length - 1) return "";
	return `${issueBase}/${s.slice(0, at)}/~issues/${s.slice(at + 1)}`;
};
const ticketLineOf = (ref) => {
	const url = ticketUrlOf(ref);
	return url ? `${ref} → ${url}` : String(ref || "");
};

// 容器化执行：镜像选择/非 root 契约/sccache/target 水位全交给仓内 canonical 脚本，
// 本仓只负责把「cargo 命令」翻成「经 scripts/test.sh 的容器命令」。
const inContainer = (cmd) => {
	const c = String(cmd || "").trim();
	if (!container || !c) return c;
	const env = `BUILD_IMAGE=${container}`;
	return c.startsWith("cargo ") ? `${env} bash scripts/test.sh -- ${c.slice(6)}` : `${env} bash -lc '${c}'`;
};

// ── G2 显式不吸收（ADR-016）：aether-ag-waves 的「任一 lane 未 PASS → **只合流 PASS 的票**，然后停」
// 这份契约**不吸收**。载体 5 沿用 pvault-wave-gate 的 `LANE_NOT_PASSED` 严契约（合并树不得带毒），
// 而 pvault 基线本身就是这个语义（exact 金标 S4 逐字节冻结），恢复原契约会直接改写历史行为。
// 声明不止是散文：`deviation` 是机器可读标记 —— 场景 R3 的 graph 投影把它钉成期望值，
// 负控「清空 deviation」证明这条声明在门禁里真有牙齿；改语义必须同步改 ADR-016 与本常量。
const DEVIATION_PARTIAL_INTEGRATE = "G2:PARTIAL_INTEGRATE_NOT_ABSORBED";

// ── infra 判定（缺陷 1 的修复，两道闸）────────────────────────────────────────
// 闸一（词表）：只留**运行环境**失败签名。裸 `vault` 已删除 —— pi-vault-rust 的每份报告都含
// `vault`，留着它会把合法 FAIL 判成 infra、修复环被提前掐断（真缺陷被放过）。
// 闸二（结构）：带 `VERDICT:` 的文本**永远不是 infra**。词表是代理物，裁决才是事实。
const INFRA_RE =
	/aborted|provider returned error|stall|timed?\s*out|timeout|ECONNRESET|ECONNREFUSED|socket hang up|fetch failed|overloaded|rate limit|\b429\b|\b40[13]\b|\b50[234]\b/i;
const VERDICT_RE = /VERDICT\s*[:：]/i;
const failTextOf = (r) => String((r && (r.output || r.reviewReport || r.review || r.error)) || "");
const infraOf = (r) => {
	const text = failTextOf(r);
	if (VERDICT_RE.test(text)) return false;
	return INFRA_RE.test(text);
};
// 判定语义是 `PASS && !FAIL`（双裁决必须视为未通过，见负控）
const verdictPassed = (t) => PASS_RE.test(String(t || "")) && !FAIL_RE.test(String(t || ""));
// BASELINE_OK 属**开闸类**标记（ADR-007）：容 Markdown 装饰；且它天然带计数尾巴
// （`BASELINE_OK: 3`），所以行锚定的 gateOpen 会漏判 —— 这里按「前缀 + 词边界」认。
const BASELINE_OK_RE = /^[\s#>*_`-]*BASELINE_OK\b/m;

const lanes = Array.isArray(args.lanes) ? args.lanes : [];
const waves = Array.isArray(args.waves)
	? args.waves.map((w, i) => ({ id: String((w && w.id) || `w${i + 1}`), lanes: Array.isArray(w && w.lanes) ? w.lanes : [] }))
	: [];
const multiWave = waves.length > 0;
// 单波与多波共用同一条「波体」：单波 = 一个匿名波，键名与提示词逐字节等于历史 pvault-wave-gate。
const waveList = multiWave ? waves : [{ id: "", lanes }];
const integrationSpec = args.integrate && typeof args.integrate === "object" ? args.integrate : null;
const gates = args.gates && typeof args.gates === "object" ? args.gates : {};
const baselineSpec = args.baseline && typeof args.baseline === "object" ? args.baseline : null;
const wantAudit = Boolean(args.audit);

// ── 提示词构造（prompt 只在被使能的段里出现；未使能 = 与历史行为逐字节相同）──────────

function prepTaskOf(laneSpec, wave0Marker) {
	return [
		"你是**波次准备者**。只做三件事：判定已完成到哪一步、幂等补齐 worktree、打印机器可读标记。不要施工、不要改业务代码。",
		"",
		`主仓: ${repoCwd}`,
		`地图: ${mapRef}`,
		"",
		"## 1. 判定波次进度（逐条跑，按结果打标记）",
		"- Wave0 是否已合入 main：",
		wave0Marker
			? `  \`git -C ${repoCwd} log --format='%h %s' main -n 200 | grep -F '${wave0Marker}'\` ⇒ 命中打 \`WAVE0_DONE\`，**并把命中的提交行原样回显**（供核对不是历史误匹配），否则什么也不打。`
			: "  （本次未声明 wave0，跳过）",
		"- 每条 lane 是否已合入 main：",
		`  对下方每个 lane 执行 \`git -C ${repoCwd} merge-base --is-ancestor <branch> main\`，返回 0 ⇒ 打 \`MERGED <id>\`。`,
		"- 集成是否已完成：",
		integrationSpec
			? `  若 \`git -C ${repoCwd} rev-parse --verify ${integrationSpec.branch}\` 成功，且**每条** lane 分支都是它的祖先 ⇒ 打 \`INTEGRATED\`。`
			: "  （本次未声明 integrate，跳过）",
		"",
		"## 2. 幂等补齐 worktree（只在缺失时创建，**绝不 reset 已有分支**）",
		"对每个 lane：",
		`- 若 \`git -C ${repoCwd} worktree list\` 已含该路径 ⇒ 跳过；`,
		`- 否则：分支已存在 ⇒ \`git -C ${repoCwd} worktree add <worktree> <branch>\`；分支不存在 ⇒ \`git -C ${repoCwd} worktree add -b <branch> <worktree> main\`。`,
		integrationSpec
			? `- integrate：同上规则，路径 \`${integrationSpec.cwd}\`，分支 \`${integrationSpec.branch}\`（缺失时从 main 建）。`
			: "",
		"",
		"## 3. 输出（**首行必须是 PREP_OK**，标记每行一个、原样输出）",
		"```\nPREP_OK\nWAVE0_DONE          # 仅当命中；紧跟一行回显 `WAVE0_EVIDENCE <commit 行>`\nMERGED <lane-id>    # 每条已合入的 lane 一行\nINTEGRATED          # 仅当集成分支已含全部 lane\n```",
		"随后附：每个 worktree 的最终状态（exists/created）、以及你实际执行的每条命令。",
		"",
		"## lane 清单",
		laneSpec || "（无）",
		"",
		"## 4. 空合并防线（LANE_AHEAD：集成前的事实，不是散文）",
		"对上表**每一条 lane 分支**实测一次相对 main 的提交数，每条 lane 打一行标记：",
		"```",
		`git -C ${repoCwd} rev-list --count main..<branch>`,
		"```",
		"```\nLANE_AHEAD <lane-id> <n>\n```",
		"- `<n>` 必须是**命令的真实输出**（十进制整数），不凭印象、不凭 lane 报告自述。",
		"- 分支不存在 / 命令失败 ⇒ `LANE_AHEAD <lane-id> UNKNOWN`（**不准猜 0，也不准省略这一行**）。",
		"- 集成段会拿它做门禁：待合 lane 的 n=0（或未知）⇒ **拒绝合并**并报 `LANE_EMPTY`。",
		"  合入空内容的「合并成功」是本仓最危险的形态：报告写成功，成果一行都没进 HEAD。",
	].join("\n");
}

function laneTaskOf(lane) {
	const lines = [
		`${lane.task}`,
		"",
		`分支: ${lane.branch}`,
		`工单（必须一手直读正文与全部评论）: ${ticketLineOf(lane.ticket)}`,
		`所属地图: ${ticketLineOf(mapRef)}`,
		`在该分支上提交（不要 push、不要动其他分支），commit message 必须含 \`${lane.ticket}\`（续跑检查点依赖它）。`,
	];
	// 分层门禁：lane 内只跑快腿（全量留给 integrate），避免「每条 lane × 每轮修复」把整波时间乘 6~9 倍
	const gateCmd = lane.gate ? String(lane.gate) : gates.laneCmd ? String(gates.laneCmd) : "";
	if (gateCmd) {
		lines.push(
			"",
			"## 门禁（你负责跑，reviewer 不重跑）",
			`- ${inContainer(gateCmd)}`,
			container
				? "镜像/非 root/sccache 全由仓内 canonical 脚本负责，别绕过它另起容器（绕过 = 换了一套验收环境）"
				: "README 里若有更权威的入口以它为准；pre-commit 钩子失败要如实报告，禁止 --no-verify",
		);
	}
	return lines.join("\n");
}

function integrateTaskOf(mergeOrder, gateCmd) {
	return [
		"把若干已通过独立审查的 lane 分支合并成一条集成分支，并证明合并树是健康的。",
		"",
		`• 集成分支: ${integrationSpec.branch}（从 main 新建或复用同名分支；不要 push）`,
		"• 合并顺序:",
		mergeOrder,
		`• 承载工单: ${(integrationSpec.tickets || []).join("、")}`,
		`• 地图: ${mapRef}（一手直读其正文、Decisions so far 与相关票）`,
		"",
		"## 断点续跑",
		`先跑 \`git merge-base --is-ancestor <branch> ${integrationSpec.branch}\` 判定哪些 lane **已在集成分支上**；已合入的不重复合并、不改写历史，只补未合的。`,
		"",
		"## 步骤",
		`1. \`git switch -C ${integrationSpec.branch} main\`（分支已存在则 \`git switch ${integrationSpec.branch}\` 后 merge main 保持先进）。`,
		"2. 按顺序逐条 `git merge --no-ff`；冲突**在集成分支内解决**，不许改写 lane 分支历史。",
		`3. 全部合并后跑门禁：\`${gateCmd}\`（容器内）。区分「合并新增失败」与「既有失败」，前者必修，后者记录。`,
		"4. 逐票核对：每张票声称的能力在合并树里的真实入口（函数/命令/守卫注册点），标 ✅/❌。",
		"5. 若发现两条 lane 的语义冲突（不是文本冲突），**停下来报**，不要自裁架构。",
		"",
		"## 交付",
		"- 合并提交清单（每个 commit 写明被并分支与工单）；\n- 门禁实测：命令 + 退出码 + 关键行；\n- 逐票核对表；\n- 未完成项与被 waived 项（必须写理由）。",
	].join("\n");
}

function baselineTaskOf(spec) {
	const path = spec.path ? String(spec.path) : "";
	const cmd = spec.cmd ? String(spec.cmd) : "cargo test --workspace --all-targets --no-fail-fast";
	return [
		"你是**波前基线**执行者。只读：跑一次全量，记录既有失败清单，不改任何业务代码。",
		"",
		`主仓: ${repoCwd}`,
		"",
		"1. 运行：",
		"```bash",
		`cd ${repoCwd}`,
		inContainer(cmd),
		"```",
		path
			? `2. 失败用例名（形如 \`test xxx ... FAILED\`）一行一个、去重排序写入 \`${path}\`：后续波次据此区分「既有失败」与「本波引入」。`
			: "2. 失败用例名一行一个、去重排序（未声明 args.baseline.path 时只回显，不落盘）。",
		"3. 编译失败（日志里没有任何 test 行）⇒ 摘要写入首行并标 `COMPILE_FAILED`。",
		"",
		"禁止：修改业务代码、提交、合并。",
		"最后一行 `BASELINE_OK: <失败数>`。",
	].join("\n");
}

function auditTaskOf(wave, passed) {
	return [
		"【波末偏离审计：不跑全量门禁，integrator 已跑过】",
		"",
		`主仓: ${repoCwd}（集成分支 \`${integrationSpec.branch}\` 已合入本波${wave.id ? ` ${wave.id}` : ""}）`,
		"本波 lane:",
		...passed.map((p) => `- ${p.id}（票 ${p.ticket}）分支 ${p.branch}`),
		"",
		"1. **合流完整性**：逐票 `git log --grep`，重点盯守卫文件、门禁接线、导出/注册面。",
		"2. **接线缺口**：模块注册、测试登记、聚合入口、构造点初始化。",
		"3. **偏离审计**：是否超出票面、是否与地图判据相悖、是否放宽既有守卫。",
		"4. **跨 lane 交互**：同一文件的多次改动是否互相抵消（A 加的字段被 B 的快照回退）。",
		"",
		"允许：git grep / git log / 读文件 / 单条守卫测试。禁止：全量门禁、重造变异台、改业务代码、自行合流。",
		"",
		"## 输出",
		"首行 `VERDICT: PASS` 或 `VERDICT: FAIL`，随后 `DEVIATION: NONE` 或逐条 `+文件:行`。",
	].join("\n");
}

function waveFixTaskOf(wave, evidence, gateCmd) {
	return [
		"波末修复轮：只修审计阻断项，不得扩面、不得削弱守卫。",
		"",
		`主仓: ${repoCwd}（分支 ${integrationSpec.branch}）`,
		`波次: ${wave.id || "（单波）"}`,
		"审计结论（你的修复清单）：",
		"```",
		clip(evidence, 4000),
		"```",
		"",
		"逐条处理（判为非缺陷须给证据）；禁止放宽/删除断言、注释用例、扩大 skip；修完重跑：",
		`- ${gateCmd}`,
		"并在集成分支上收口本次修复。",
		DELIVERY_RULE,
	].join("\n");
}

// ── 单 lane 扇出：并行单位是 lane（无阶段屏障）；writer-guard W4 的变异锚点钉在下面三行 ──
function fanOut(lanesToRun) {
	return runs.all(lanesToRun.map((lane) =>
		loop(
			`lane-${lane.id}`,
			lane.cwd,
			laneTaskOf(lane),
			maxRounds,
			1,
			"",
			retries,
		),
	));
}

// infra 分流（教训 #2）：provider 抖动只重试、不消耗审查轮；key 必须换（同 key 会命中 receipt 缓存）。
function retryInfraLanes(lanesToRun, results) {
	let chain = Promise.resolve(results);
	lanesToRun.forEach((lane, i) => {
		chain = chain.then((acc) => {
			const r = acc[i];
			if (!r || r.ok || !infraOf(r)) return acc;
			return loop(`lane-${lane.id}-infra`, lane.cwd, laneTaskOf(lane), maxRounds, 1, "", retries).then((again) => {
				acc[i] = again && !again.ok && infraOf(again) ? Object.assign(again, { verdict: "REVIEWER_INFRA" }) : again;
				return acc;
			});
		});
	});
	return chain;
}

// ── 阶段 0：波前基线（aether-ag-waves 吸收；未声明 args.baseline 即整段不出现）──
let baseline = null;
if (baselineSpec && !args.resumeFrom) {
	const bl = await retryRun(
		"baseline",
		{ label: "波前全量基线（既有失败清单）", agent: "delegate", cwd: repoCwd, task: baselineTaskOf(baselineSpec) },
		retries,
	);
	const blOut = bl && bl.output ? String(bl.output) : "";
	baseline = {
		ok: Boolean(bl && bl.ok) && BASELINE_OK_RE.test(blOut),
		path: baselineSpec.path ? String(baselineSpec.path) : "",
		report: clip(blOut, 2000),
	};
	if (!baseline.ok) {
		return {
			ok: false,
			stage: "baseline",
			reason: "BASELINE_FAILED",
			note: "波前基线未打出 BASELINE_OK：不猜「既有失败」，否则本波引入的失败会被旧账洗白",
			baseline,
		};
	}
}

const waveResults = [];
const startIdx =
	multiWave && resumeFrom !== "auto" && resumeFrom !== "lanes" && resumeFrom !== "integrate"
		? Math.max(0, waveList.findIndex((w) => w.id === resumeFrom))
		: 0;

for (let wi = startIdx; wi < waveList.length; wi += 1) {
	const wave = waveList[wi];
	const waveLanes = Array.isArray(wave.lanes) ? wave.lanes : [];
	const laneSpec = waveLanes.map((l) => `- id=${l.id} branch=${l.branch} worktree=${l.cwd} ticket=${l.ticket}`).join("\n");
	// Wave0 只在第一波出现：它是「切 lane 之前」的全波串行闸门，不是每波都重跑的门
	const wave0Spec = wi === 0 && args.wave0 && typeof args.wave0 === "object" ? args.wave0 : null;
	const wave0Ticket = wave0Spec && wave0Spec.ticket ? String(wave0Spec.ticket) : "";
	// 续跑标记必须用**完整工单引用**（如 pi-vault-rust#28）：只用 `#28` 会命中仓库历史提交里的旧编号。
	const wave0Marker = (wave0Spec && wave0Spec.marker) || wave0Ticket;

	// ── 阶段 0.5：prep（仓库即检查点 + worktree 幂等重建）──
	const prep = await retryRun(
		multiWave ? `prep-${wave.id}` : "prep",
		{ label: "波次准备（检查点 + worktree）", agent: "delegate", cwd: repoCwd, task: prepTaskOf(laneSpec, wave0Marker) },
		retries,
	);
	const prepOut = prep && prep.output ? String(prep.output) : "";
	if (!gateOpen(prepOut, "PREP_OK")) {
		const fail = {
			ok: false,
			stage: "prep",
			reason: "PREP_FAILED",
			note: "prep 未打出 PREP_OK：不猜进度、不施工（避免把已完成的工作重做一遍）",
			prep: clip(prepOut, 4000),
		};
		if (!multiWave) return fail;
		waveResults.push(Object.assign({ id: wave.id }, fail));
		break;
	}

	// 跳过类标记一律 doneMark（严格，独立成行）：散文提及与 Markdown 装饰都不算「已完成」（ADR-007）
	const mergedIds = marks(prepOut, /^MERGED\s+(\S+)\s*$/).filter((id) => doneMark(prepOut, `MERGED ${id}`));
	// Wave0 必须「独立成行」且带证据行，双条件才算完成（宁可多跑一次，不可静默跳过）
	const wave0Done = doneMark(prepOut, "WAVE0_DONE") && hasEvidence(prepOut, "WAVE0");
	const integrated = doneMark(prepOut, "INTEGRATED");
	const skipWave0 = resumeFrom === "lanes" || resumeFrom === "integrate" || wave0Done;

	// ── 阶段 1：Wave0 串行闸门 ──
	let wave0 = null;
	if (!wave0Spec || !wave0Spec.cwd || !wave0Spec.task) {
		wave0 = null;
	} else if (skipWave0) {
		wave0 = { ok: true, round: 0, skipped: true, reason: wave0Done ? "WAVE0_DONE" : "resumeFrom=" + resumeFrom };
	} else {
		wave0 = await loop(
			"wave0",
			wave0Spec.cwd,
			`${wave0Spec.task}\n\n工单（必须一手直读正文与全部评论，禁止二手转述）: ${wave0Spec.ticket}\n所属地图: ${mapRef}\n完成后提交，commit message 必须含 \`${wave0Spec.ticket}\`（续跑检查点依赖它）。`,
			maxRounds,
			1,
			"",
			retries,
		);
		if (!wave0.ok) {
			const fail = {
				ok: false,
				stage: "wave0",
				reason: "WAVE0_GATE_NOT_PASSED",
				note: "闸门未通过：不切 Lane、不产生任何 lane 分支",
				prep: { merged: mergedIds, wave0Done, integrated },
				wave0,
			};
			if (!multiWave) return fail;
			waveResults.push(Object.assign({ id: wave.id }, fail));
			break;
		}
	}

	// ── 阶段 2：多 Lane 并行（跳过已合入的；每条 Lane 自带闭环）──
	let lanesToRun = waveLanes.filter((l) => !mergedIds.includes(l.id));
	if (resumeFrom === "integrate") lanesToRun = [];

	const laneResults = await fanOut(lanesToRun);
	await retryInfraLanes(lanesToRun, laneResults);

	const passed = [];
	const rejected = [];
	lanesToRun.forEach((lane, i) => {
		const r = laneResults[i];
		const entry = { id: lane.id, branch: lane.branch, cwd: lane.cwd, ticket: lane.ticket, result: r };
		if (r && r.ok) passed.push(entry);
		else rejected.push(entry);
	});
	const skipped = waveLanes.filter((l) => mergedIds.includes(l.id)).map((l) => ({ id: l.id, branch: l.branch, resumed: true }));

	if (rejected.length > 0) {
		const fail = {
			ok: false,
			stage: "lanes",
			reason: "LANE_NOT_PASSED",
			note: "拒绝进入集成：任何 Lane 未过审都会让合并树带毒",
			prep: { merged: mergedIds, wave0Done, integrated },
			wave0: wave0 ? { ok: wave0.ok, round: wave0.round, skipped: Boolean(wave0.skipped) } : null,
			passed: passed.map((p) => ({ id: p.id, branch: p.branch, round: p.result.round })),
			skipped,
			rejected: rejected.map((r) => ({ id: r.id, branch: r.branch, result: r.result })),
			resumeHint: "修复后原样重发同一脚本 + 同一 args（已合入的 lane 会自动跳过）",
		};
		if (!multiWave) return fail;
		// 显式不吸收的落地标记（ADR-016）：单波分支逐字节保持历史形状（S4 是 exact 金标），
		// 因此 deviation 只挂在**多波**这一支上 —— 它恰好也是「部分 lane 过审」的机器可读断点。
		waveResults.push(Object.assign({ id: wave.id, deviation: DEVIATION_PARTIAL_INTEGRATE }, fail));
		break;
	}

	// ── 阶段 3：集成（单写手 + 门禁 + 偏离审计）──
	if (!integrationSpec || !integrationSpec.cwd) {
		const stop = {
			ok: true,
			stage: "lanes",
			note: "未提供 args.integrate：停在已过审的分支上，等宿主决定合并",
			prep: { merged: mergedIds, wave0Done, integrated },
			lanes: passed.map((p) => ({ id: p.id, branch: p.branch, cwd: p.cwd, round: p.result.round })),
			skipped,
		};
		if (!multiWave) return stop;
		waveResults.push(Object.assign({ id: wave.id }, stop));
		continue;
	}

	// ── 空合并防线（#10 重开③）：prep 打的是 git 事实，flow 只认标记 ──
	// 事故形态：lane worker 没 commit ⇒ `git merge lane/xxx` 合入**空内容**，集成报告却写「合并成功」。
	// flow 跑在 vm 沙箱里（无 fs / 无 git），所以「数提交」只能由 prep（有工具的子代理）真跑 git 后打标记，
	// 这里只读标记。判据是 **fail-closed**：标记缺失 / 不可解析 也算「未知 ⇒ 拒绝」——
	// 「没打标记就当它有提交」正是静默合入空内容的入口。
	const aheadById = new Map();
	for (const line of prepOut.split("\n")) {
		const m = /^\s*LANE_AHEAD[ \t]+(\S+)[ \t]+(\S+)[ \t]*$/.exec(line);
		if (m) aheadById.set(m[1], m[2]);
	}
	const emptyLanes = [];
	for (const lane of passed) {
		const raw = aheadById.get(lane.id);
		const ahead = raw !== undefined && /^\d+$/.test(raw) ? Number(raw) : null;
		if (ahead === null || ahead === 0) emptyLanes.push({ id: lane.id, branch: lane.branch, ahead });
	}
	if (emptyLanes.length > 0) {
		const refused = {
			ok: false,
			stage: "integrate",
			reason: "LANE_EMPTY",
			note: "拒绝集成：待合 lane 的分支上没有进 HEAD 的提交（标记缺失也算未知）。合入空内容的「合并成功」是最危险的形态。",
			prep: { merged: mergedIds, wave0Done, integrated },
			wave0: wave0 ? { ok: wave0.ok, round: wave0.round, skipped: Boolean(wave0.skipped) } : null,
			passed: passed.map((p) => ({ id: p.id, branch: p.branch, round: p.result.round })),
			skipped,
			empty: emptyLanes,
			resumeHint: "让该 lane 的 worker 真把改动 git commit（不要 push），再原样重发同一 args（prep 会重打 LANE_AHEAD）",
		};
		if (!multiWave) return refused;
		waveResults.push(Object.assign({ id: wave.id }, refused));
		break;
	}

	const mergeOrder = waveLanes
		.map((l, i) => `${i + 1}. ${l.branch}（票 ${l.ticket}）${mergedIds.includes(l.id) ? " —— 已合入 main，跳过" : ""}`)
		.join("\n");
	const gateCmd =
		integrationSpec.gateCmd ||
		(gates.waveCmd
			? inContainer(String(gates.waveCmd))
			: 'bash scripts/run-with-sccache.sh -i localhost/pi-rust-napi "cargo fmt --all -- --check && cargo clippy --all-targets -- -D warnings && cargo test"');

	const integrate =
		integrated && resumeFrom !== "integrate" && resumeFrom !== "lanes"
			? { ok: true, skipped: true, reason: "INTEGRATED" }
			: await loop("integrate", integrationSpec.cwd, integrateTaskOf(mergeOrder, gateCmd), 1 + repairRounds, 1, "", retries);

	// ── 阶段 4：波末偏离审计 + 有界修复环（onedev-wave 吸收；未声明 args.audit 即整段不出现）──
	let audit = null;
	let auditPass = true;
	let auditRounds = 0;
	if (wantAudit) {
		const auditKey = multiWave ? `audit-${wave.id}` : "audit";
		auditPass = false;
		let auditText = "";
		audit = await retryRun(
			auditKey,
			{ label: "波末偏离审计", agent: "reviewer", cwd: integrationSpec.cwd, task: auditTaskOf(wave, passed) },
			retries,
		);
		auditText = audit && audit.output ? String(audit.output) : "";
		auditPass = Boolean(audit && audit.ok) && verdictPassed(auditText);
		while (!auditPass && auditRounds < waveRepairRounds) {
			auditRounds += 1;
			const fix = await retryRun(
				`${multiWave ? `wfix-${wave.id}` : "wfix"}-${auditRounds}`,
				{ label: `波末修复 R${auditRounds}`, agent: "worker", cwd: integrationSpec.cwd, task: waveFixTaskOf(wave, auditText, gateCmd) },
				retries,
			);
			if (!fix || !fix.ok) break;
			audit = await retryRun(
				`${auditKey}-r${auditRounds}`,
				{
					label: `复审计 R${auditRounds}`,
					agent: "reviewer",
					cwd: integrationSpec.cwd,
					task:
						auditTaskOf(wave, passed) +
						"\n\n## 复验：只核对上轮阻断项是否真解决、有无新偏离。上轮结论：\n```\n" +
						clip(auditText, 2500) +
						"\n```",
				},
				retries,
			);
			auditText = audit && audit.output ? String(audit.output) : "";
			auditPass = Boolean(audit && audit.ok) && verdictPassed(auditText);
		}
	}

	// 单波与多波共用同一份收口字段；**键序**是 exact 金标的一部分（单波分支的键序 = 历史 pvault 契约）
	const tail = {
		prep: { merged: mergedIds, wave0Done, integrated },
		wave0: wave0 ? { ok: wave0.ok, round: wave0.round, skipped: Boolean(wave0.skipped) } : null,
		lanes: passed.map((p) => ({ id: p.id, branch: p.branch, round: p.result.round })),
		skipped,
	};
	const deployHint = integrate.ok ? `cd ${integrationSpec.cwd} && bash scripts/deploy-local.sh` : null;
	const resumeHint = integrate.ok ? null : "修复后原样重发同一脚本 + 同一 args（prep 会按 git 事实跳过已完成部分）";
	const gated = Boolean(integrate.ok) && (!wantAudit || auditPass);

	if (!multiWave) {
		const single = Object.assign({ ok: gated, stage: "integrate" }, tail, { integrate, deployHint, resumeHint });
		if (baseline) single.baseline = baseline;
		if (wantAudit) {
			single.auditOk = auditPass;
			single.auditRounds = auditRounds;
		}
		return single;
	}

	// 多波收口：只有「本波**真跑的**每条 lane 都过审」且「集成 + 审计双绿」才算 done。
	// 分母必须是 lanesToRun（= 本波 lane 减去 prep 打 `MERGED` 跳过的），不能是 waveLanes：
	// 被跳过的 lane 永不进 passed，用全量当分母会把「已合流」误判成「未收口」并 break，
	// 于是后续波次全不跑（#7 独立验收 G1 的最小复现）。单波分支只看 gated，这里补齐同口径。
	const waveOk = gated && passed.length === lanesToRun.length;
	waveResults.push(
		Object.assign({ id: wave.id, ok: waveOk, stage: waveOk ? "done" : integrate.ok ? "audit" : "integrate" }, tail, {
			integrate: { ok: Boolean(integrate.ok), skipped: Boolean(integrate.skipped), round: integrate.round },
			audit: wantAudit ? { ok: auditPass, rounds: auditRounds } : null,
			deployHint,
			resumeHint,
		}),
	);
	if (!waveOk) break;
}

const allOk = waveResults.length === waveList.length - startIdx && waveResults.every((w) => w.ok);
return {
	ok: allOk,
	mode: "waves",
	stage: allOk ? "done" : waveResults.length > 0 ? waveResults[waveResults.length - 1].stage : "prep",
	baseline,
	waves: waveResults,
	stopHint: allOk ? null : "停在第一个未收口的波次：修复后原样重发同一 args（resumeFrom=<波次 id> 只重跑未收口的波）",
};

