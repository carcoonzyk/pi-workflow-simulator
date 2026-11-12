/**
 * lm-p5-w5-loop —— wayfinder 施工循环（LivingMemory #130 / #135）
 *
 * 本地工具，**不进仓库**（`.pi/workflows/` 已在 .gitignore）。模拟器腿在同仓外的
 * `pi-workflow-simulator/scenarios/r9/`（14 条，改脚本必须重跑并重锚 target 摘要）。
 *
 * 形状：preflight(只读,advisory) → 每 Lane 有界 worker⇄reviewer 循环 → 合流 → 组合审查(fresh)。
 *
 * ## 判词契约（八条不变量）
 *  1. 裁决只认**子代理消息的最后一段**；块外一切（含「无 MAP_CONTRADICTION: YES」这种否定声明）都是散文。
 *  2. 块必须自洽：PASS 配阻断项、FAIL 无阻断项、BLOCKERS 数与 B 行数不等，都判非法块。
 *  3. 非法块不是 FAIL，是 INVALID：不放行，也不冒充一个可修的判词；原样退回下一轮。
 *  4. 熔断按**阻断项内容集合**判（编号会重排，内容不会）；frontmatter 只有计数，同计数不算同缺陷。
 *  5. oracle 每 Lane 只 1 次，必须有 `CONTINUE: YES|NO`；解析不出就停，不猜。
 *  6. 只有全部 Lane 真 PASS 才合流；合流树门禁红不回滚（它是证据），只报 GATE_RED。
 *  7. 组合审查是另一次 fresh reviewer：单 Lane PASS ≠ 组合 PASS。
 *  8. 只读阶段（preflight）**永不阻断**：它可以误判/不吐块，但不得钉死流水线。
 *
 * ## 真机事故 → 现守卫（都是实测，不是假想）
 * | 事故 | 现在的形状 |
 * | --- | --- |
 * | 否定声明误触 oracle（pi-onedev W2 r1） | 只读末段围栏块 |
 * | `task` 传成数组，宿主 0s 炸 | `taskText()` 在构建期断言非空字符串（6 个派发点全包） |
 * | 宿主在消息后追加 `Output saved to: …` | `stripHarnessTrailer()` 只剥这一类尾巴 |
 * | reviewer 从不写块，只写 YAML 头（6/6） | 块优先，`---` 头兜底；两样都没有才 INVALID |
 * | 合流者只写 `STATE=OK。未回滚…` | `stateLineOf()` 行首锚定读三态 |
 * | 合流信息丢票号 ⇒ 下游闸拒收真实合入 | 合流命令模板强制带票号 |
 * | 只读预检把「HEAD 不等」判成 BLOCKED，钉死流水线 | preflight 恒 advisory |
 * | `PASS` 之后仍背着上一轮阻断项 | PASS 清空 blockers |
 *
 * ## 内核事实（读 pi-subagents docs/workflows.md，不靠记忆）
 *  - 嵌套 async 函数被拒 ⇒ 所有 helper 同步；`attempt()` 返回 promise 而非 async；
 *  - 同一 key 只能配同一组 params ⇒ 每轮 key 带 `.r<round>`；
 *  - 不用 runs.lanes / runs.host / runs.status / runs.steer（模拟器未建模 = 无法验证）。
 */

// ============================== §1 参数与形状校验 ==============================
const MAP_REFS = Array.isArray(args.mapRefs) ? args.mapRefs : ["LivingMemory#130", "LivingMemory#135"];
const SKILL = "/absolute/project/Workspace/gitea/github/AI/AGENT/SKILLS/mattpocock-skills/skills/engineering/wayfinder/SKILL.md";
const PLAN = "/mnt/tmp/livingmemory-v5-p5-construction-plan-20261110.md";
const TAG = "lm-p5-w5-loop";
const maxRounds = args.maxRounds === undefined ? 3 : args.maxRounds;
const { preflight, integrate, audit, lanes } = args;

function fail(message) {
	throw new Error(TAG + ": " + message);
}
function requireString(value, name) {
	if (typeof value !== "string" || value.length === 0) fail(name + " must be a non-empty string");
}
if (!Array.isArray(lanes) || lanes.length === 0) fail("args.lanes must be a non-empty array");
if (typeof maxRounds !== "number" || maxRounds < 1 || maxRounds > 5) fail("args.maxRounds must be a number in 1..5");
for (const lane of lanes) {
	for (const key of ["id", "ticket", "cwd", "branch", "briefPath", "evidenceDir", "reportBase", "gate"]) {
		requireString(lane[key], "lane." + key);
	}
}
for (const stage of [["preflight", preflight], ["integrate", integrate], ["audit", audit]]) {
	if (stage[1] === null || typeof stage[1] !== "object") fail("args." + stage[0] + " must be an object");
	requireString(stage[1].cwd, "args." + stage[0] + ".cwd");
}
requireString(integrate.branch, "args.integrate.branch");
if (!Array.isArray(integrate.order)) fail("args.integrate.order must be an array");
requireString(integrate.evidenceDir, "args.integrate.evidenceDir");
requireString(audit.reportPath, "args.audit.reportPath");

// ============================== §2 派发 ==============================
/** 子代理失败时 `runs.run` 会**抛**，不是回 ok:false ⇒ 一律收成 {ok,error}。 */
function attempt(key, launch) {
	let pending;
	try {
		pending = runs.run(key, launch);
	} catch (error) {
		return Promise.resolve({ ok: false, error: error instanceof Error ? error.message : String(error) });
	}
	return pending.then(
		(result) => ({ ok: true, result }),
		(error) => ({ ok: false, error: error instanceof Error ? error.message : String(error) }),
	);
}

function taskText(value, what) {
	if (typeof value !== "string" || value.trim().length === 0) {
		fail(what + " task must be a non-empty string, saw " + (Array.isArray(value) ? "array" : typeof value));
	}
	return value;
}

function outputOf(result) {
	return result !== null && typeof result.output === "string" ? result.output : "";
}

function settle(name, outcome) {
	return outcome.ok && outcome.result.ok === true
		? { failed: false, text: outputOf(outcome.result), error: "" }
		: { failed: true, text: "", error: outcome.ok ? name + " returned ok=false" : outcome.error };
}

// ============================== §3 机器事实解析 ==============================
/** 宿主给 `output:` 绑定的子代理追加的尾巴：只剥「空行 + Output saved to:」；子代理自己的散文照旧判非法。 */
function stripHarnessTrailer(text) {
	const lines = String(text === null || text === undefined ? "" : text).split("\n");
	for (;;) {
		const last = lines.length === 0 ? "" : lines[lines.length - 1].trim();
		if (lines.length > 0 && (last === "" || last.startsWith("Output saved to:"))) {
			lines.pop();
			continue;
		}
		break;
	}
	return lines.join("\n");
}

/** 只认消息的最后一段围栏块；块外文字（含块标记的提及）不参与判决。 */
function tailBlock(text, begin, end) {
	const body = stripHarnessTrailer(text).trimEnd();
	if (body.length < begin.length + end.length) return null;
	if (body.slice(body.length - end.length) !== end) return null;
	const at = body.lastIndexOf(begin);
	if (at < 0) return null;
	const inner = body.slice(at + begin.length, body.length - end.length);
	return inner.includes(begin) ? null : inner;
}

/** 块内单行字段：必须出现且只出现一次（不取最后一个糊过去）。 */
function singleField(inner, name) {
	const pattern = "^[ \\t]*" + name + ":[ \\t]*(.*?)[ \\t]*$";
	const hits = inner.match(new RegExp(pattern, "gm"));
	if (hits === null) return { found: false, duplicated: false, value: "" };
	if (hits.length !== 1) return { found: true, duplicated: true, value: "" };
	return { found: true, duplicated: false, value: hits[0].replace(new RegExp("^[ \\t]*" + name + ":[ \\t]*"), "").trim() };
}

/** 子代理自带的 YAML 头（`verdict:` / `blockers_count:`）：位置固定、可机器解析的事实，作为第二形态。 */
function frontmatterFields(text) {
	const body = stripHarnessTrailer(text).trimStart();
	if (!body.startsWith("---")) return null;
	const close = body.indexOf("\n---", 3);
	if (close < 0) return null;
	const fields = {};
	for (const line of body.slice(3, close).split("\n")) {
		const match = /^([A-Za-z_][A-Za-z0-9_]*):[ \t]*(.*)$/.exec(line.trim());
		if (match !== null) fields[match[1]] = match[2].trim();
	}
	return fields;
}

function normLine(text) {
	return String(text).toLowerCase().replace(/\s+/g, " ").trim();
}

function sameBlockerSet(left, right) {
	if (left.length !== right.length) return false;
	const a = left.map(normLine).sort();
	const b = right.map(normLine).sort();
	for (let index = 0; index < a.length; index += 1) if (a[index] !== b[index]) return false;
	return true;
}

function invalid(reason, blockers, source) {
	return { ok: false, reason, verdict: "UNPARSED", contradiction: "NONE", blockers: blockers || [], source: source || "none" };
}

/** Lane 裁决：围栏块优先（带阻断项原文与矛盾路由），其次原生 frontmatter（只有计数）。 */
function parseLaneVerdict(text) {
	const inner = tailBlock(text, "=== LANE VERDICT ===", "=== END LANE VERDICT ===");
	if (inner === null) return parseFrontmatterVerdict(text);

	const verdictField = singleField(inner, "VERDICT");
	if (!verdictField.found || verdictField.duplicated) return invalid("verdict-line-missing-or-duplicated");
	const verdict = verdictField.value.toUpperCase();
	if (verdict !== "PASS" && verdict !== "FAIL") return invalid("verdict-must-be-PASS-or-FAIL");

	const contraField = singleField(inner, "MAP_CONTRADICTION");
	if (!contraField.found || contraField.duplicated) return invalid("map-contradiction-line-missing-or-duplicated");
	const contradiction = contraField.value.toUpperCase();
	if (contradiction !== "NONE" && contradiction !== "YES") return invalid("map-contradiction-must-be-NONE-or-YES");

	const blockers = inner
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => /^B\d+:/.test(line))
		.map((line) => line.replace(/^B\d+:[ \t]*/, ""));
	if (verdict === "PASS" && blockers.length > 0) return invalid("pass-with-blockers-is-incoherent", blockers);
	if (verdict === "FAIL" && blockers.length === 0) return invalid("fail-without-blockers-is-incoherent");

	const countField = singleField(inner, "BLOCKERS");
	if (countField.found && !countField.duplicated && Number(countField.value) !== blockers.length) {
		return invalid("blocker-count-mismatch", blockers);
	}
	return { ok: true, reason: "", verdict, contradiction, blockers, source: "block" };
}

function parseFrontmatterVerdict(text) {
	const front = frontmatterFields(text);
	const rawVerdict = front === null ? "" : String(front["verdict"] || "").toUpperCase();
	if (rawVerdict !== "PASS" && rawVerdict !== "FAIL") return invalid("neither-machine-block-nor-frontmatter-verdict");
	const rawCount = front["blockers_count"];
	const count = rawCount === undefined || !/^\d+$/.test(rawCount) ? null : Number(rawCount);
	if (rawVerdict === "PASS" && count !== null && count > 0) return invalid("frontmatter-pass-with-blockers-is-incoherent");
	if (rawVerdict === "FAIL" && (count === null || count === 0)) return invalid("frontmatter-fail-without-blocker-count");
	return {
		ok: true,
		reason: "",
		verdict: rawVerdict,
		contradiction: "NONE",
		blockers: count === null || count === 0 ? [] : ["<frontmatter> blockers_count=" + count],
		source: "frontmatter",
	};
}

/** 预检恒 advisory：它出证据，不阻断（真闸在下游：每 Lane 以 git status 开场，合流自检三棵树+判词）。 */
function parsePreflight(text) {
	const inner = tailBlock(text, "=== PREFLIGHT ===", "=== END PREFLIGHT ===");
	if (inner === null) {
		return { advisory: true, state: "ADVISORY_UNPARSED", base: "", reason: "preflight 未给出机器块：按 advisory 放行，判据降级为下游自检", overlap: "UNKNOWN" };
	}
	const field = (name) => singleField(inner, name);
	const state = field("STATE");
	const base = field("BASE");
	const reason = field("REASON");
	const overlap = field("OVERLAP");
	return {
		advisory: true,
		state: state.found && !state.duplicated ? state.value.toUpperCase() : "ADVISORY_UNPARSED",
		base: base.found ? base.value : "",
		reason: reason.found ? reason.value : "",
		overlap: overlap.found ? overlap.value : "UNKNOWN",
	};
}

function parseOracle(text) {
	const inner = tailBlock(text, "=== ORACLE RULING ===", "=== END ORACLE RULING ===");
	if (inner === null) return { ok: false, continue: "UNPARSED" };
	const field = singleField(inner, "CONTINUE");
	if (!field.found || field.duplicated) return { ok: false, continue: "UNPARSED" };
	const value = field.value.toUpperCase();
	return value === "YES" || value === "NO" ? { ok: true, continue: value } : { ok: false, continue: "UNPARSED" };
}

/** 合流三态：实测形态 `STATE=OK。未回滚…` ⇒ 锚行首，值后允许接理由。 */
function stateLineOf(text) {
	const match = /^[ \t]*STATE[ \t]*[:=][ \t]*(OK|GATE_RED|CONFLICT_STOP)\b/m.exec(stripHarnessTrailer(text));
	return match === null ? "" : match[1];
}

/** 实测形态 `PRE=560ed4f… → POST=343f815…`（同一行）⇒ 按 token 锚定。 */
function shaLineOf(text, name) {
	const match = new RegExp("\\b" + name + "[ \\t]*[:=][ \\t]*([0-9a-f]{7,40})").exec(stripHarnessTrailer(text));
	return match === null ? "" : match[1];
}

function parseIntegration(text) {
	const inner = tailBlock(text, "=== INTEGRATION ===", "=== END INTEGRATION ===");
	if (inner === null) {
		const state = stateLineOf(text);
		return {
			ok: state === "OK",
			state: state === "" ? "UNPARSED" : state,
			pre: shaLineOf(text, "PRE"),
			post: shaLineOf(text, "POST"),
			source: state === "" ? "none" : "state-line",
		};
	}
	const state = singleField(inner, "STATE");
	const pre = singleField(inner, "PRE");
	const post = singleField(inner, "POST");
	const value = state.found && !state.duplicated ? state.value.toUpperCase() : "UNPARSED";
	return { ok: value === "OK", state: value, pre: pre.found ? pre.value : "", post: post.found ? post.value : "", source: "block" };
}

function workerReport(lane, round) {
	return lane.reportBase + "-worker" + (round === 1 ? "" : "-r" + round) + ".md";
}
function reviewReport(lane, round) {
	return lane.reportBase + "-review" + (round === 1 ? "" : "-r" + round) + ".md";
}

// ============================== §4 任务构造 ==============================
const HARNESS_NOTE = "宿主会在你的消息末尾追加一行 `Output saved to: …`，编排器只剥这一行；**你自己**写在块后面的任何内容都会判非法。";

function laneHead(lane, round, lastRound) {
	return [
		"你是 " + lane.ticket + "（Lane `" + lane.id + "`）本轮的**唯一写者**，第 " + round + "/" + lastRound + " 轮。",
		"",
		"## 工作树（唯一可写目录，分支 " + lane.branch + "）",
		lane.cwd,
		"禁写主仓、禁建 worktree、禁 push。",
		"",
		"## 一手直读（缺一条即不得开工，禁止用本提示的摘要替代）",
		"1. wayfinder 技能：" + SKILL,
		"2. 地图：" + MAP_REFS.join(" + ") + "（onedev_issue get，include description）；本票 " + lane.ticket + "（description + method:\"get_comments\" 全部评论）。",
		"3. 本轮施工简报（宿主写的写域与追加要求，优先于任何上游转述）：" + lane.briefPath,
		"4. 施工规划 §8 门禁纪律：" + PLAN,
	];
}

/** 上一轮判词的三种来源：原文 / 宿主移交的文件 / 没有可解析块。 */
function carrySection(carry) {
	if (carry.reviewText.length > 0) {
		return [
			"## 上一轮 fresh reviewer 的判词（原文；逐条修完，不要只改被点名的那一行）",
			carry.reviewText,
			"",
			"## 机器块解析结果（编排器读到的，不是 reviewer 的散文）",
			"verdict=" + carry.verdict + " · 非法原因=" + (carry.reason === "" ? "无" : carry.reason) + " · 阻断项=" + carry.blockers.length,
		];
	}
	if (carry.carryPath.length > 0) {
		return [
			"## 上一轮 fresh reviewer 的判词（宿主移交的原文文件：用 read 直读全文，禁止依赖任何转述）",
			carry.carryPath,
			"",
			"判词里的每一条阻断项都是本轮的验收面；不要在没修完的情况下申请下一轮。",
		];
	}
	return ["## 上一轮 reviewer 没有给出可解析的机器块：判词非法。", "本轮先按票面与简报自证，并在报告里说明上一轮为什么产出非法块。"];
}

function workerTask(lane, round, carry) {
	const base = laneHead(lane, round, carry.lastRound).concat([
		"",
		"## 硬纪律",
		"- TDD 双轨：先写**可编译**测试并实测因目标行为缺失而红（red 日志落盘），再最小实现转绿；编译错误不算 Red。",
		"- 修复/守卫类改动：先在目标生产机制做可编译破坏，实测红在**点名该机制**的断言行，再实现并还原；`is_err()`/`len()>0`/日志文本不算有效守卫。",
		"- 禁删或注释断言、放宽阈值、吞异常、静默 skip；禁把未跑写成通过；禁改冻结判据来迁就实现。",
		"- 尺寸：单文件 ≤300 行基准；已 ≥500 行的文件新增逻辑须抽到同级模块；单次 write ≤300 行。",
		"- 脚本/日志/证据只写 " + lane.evidenceDir + "；禁止写 /tmp；证据不得提交进仓库。",
		"- 凭证只经进程环境注入，不写文件、不写日志、不写工单评论。",
		"- 不碰生产：生产库读写、部署、重启、切流都要用户单独授权，本票都不做。",
		"",
		"## 门禁（逐腿记 rc；最后一行必须是 `GATE: ALL GREEN`）",
		lane.gate,
		"",
		"## 生产路径可执行证据（单测断言转述不算证据）",
		"给出真实入口跑出来的可复核输出（脚本 + 输出落证据目录），并写明哪一段是**真实生产调用链**、哪一段只是断言。",
		"",
		"## 交付",
		"1. 提交到本工作树（`type(scope): … (" + lane.ticket + " r" + round + ")`），提交后 `git status --porcelain` 为空（子代理自己的 context.md 除外）。",
		"2. 写者报告：" + workerReport(lane, round) + "（≤120 行）。",
		"3. **你的最后一条消息就是本轮报告正文**（≤120 行）：状态、提交 sha、门禁四腿 rc 与终局计数、证据绝对路径、3 条最关键事实。",
		"   不要再返回另一段摘要覆盖它 —— 编排器读到的就是这条消息（宿主会在末尾追加一行 `Output saved to: …`，编排器会剥掉）。",
	]);
	const firstOfRun = round === carry.firstRound && carry.reviewText.length === 0 && carry.carryPath.length === 0;
	if (firstOfRun) return base.join("\n");
	return base
		.concat([""])
		.concat(carrySection(carry))
		.concat(["", carry.oracleRuling === "" ? "" : "## oracle 对地图矛盾的裁决（本轮必须服从，不得另择）\n" + carry.oracleRuling])
		.join("\n");
}

function reviewerTask(lane, round, workerText, carry) {
	const carriedReview = carry.carryPath === "" ? reviewReport(lane, round - 1) : carry.carryPath;
	const prior = round === carry.firstRound && carry.carryPath === ""
		? ""
		: "7. 上一轮判词（本轮逐条确认是否真修好，不采信写者自述）：" + carriedReview + (carry.carryPath === "" ? "" : "（续跑轮：宿主移交的原文，逐条确认）");
	return laneHead(lane, round, carry.lastRound)
		.concat([
			"",
			"你现在是 fresh 独立 reviewer（第 " + round + " 轮复审）：**只读**，不改码、不提交、不重跑全量门禁。",
			"审查三件事：凭证验伪 / 偏离审查 / 意图对齐。门禁是写者的事：只允许**单个定向命令**证伪，禁止跑 `" + lane.gate + "`。",
			"",
			"## 追加直读",
			"5. 写者本轮报告（原文，供交叉核对，不是已证事实）：" + workerReport(lane, round),
			"6. 证据目录：" + lane.evidenceDir,
			prior,
			"",
			"## 工作树",
			lane.cwd + " — `git log --oneline -3` / `git show --stat HEAD` / `git show HEAD` / `git status --short`",
			"",
			"## 写者本轮返回的摘要（原文）",
			"<<<WORKER_REPORT_BEGIN",
			workerText,
			"WORKER_REPORT_END",
			"",
			"## 必须回答",
			"1. 凭证：每条断言能否被证据文件 / 提交内容 / 代码本身证实？点名哪些断言没有凭证。",
			"2. 偏离：是否越出票面与本轮简报的写域？是否偷换业务语义、放宽判据、改禁改面？",
			"3. 弱化：删断言、放宽阈值、跳过用例、mock 冒充生产路径、守卫红在无关位置、把未跑写成通过？",
			"4. 牙齿：本票新增的每个事实源/消费点，自己施加 ≥1 次**可编译变异**证明定向红（并立即原子还原：md5 或 `git status` 无残留）。",
			"5. 尺寸与纪律：>500 行、/tmp 写入、证据入库、凭证入日志、冻结件被改。",
			"",
			"## 输出",
			"报告写到 " + reviewReport(lane, round) + "（必须用 write 落盘；只把内容当返回值不算交付）。",
			"缺陷每条给 文件:行 + 为什么是缺陷 + 可执行修法。",
			"",
			"## 机器块（必须是你**最后一条消息的最后一段**；块外的任何 MAP_CONTRADICTION 字样都只是散文，编排器不读）",
			HARNESS_NOTE,
			"=== LANE VERDICT ===",
			"VERDICT: PASS 或 FAIL",
			"BLOCKERS: <整数，等于下面 B 行条数；PASS 必须为 0>",
			"B1: <file:line — 原因 (修法)>",
			"MAP_CONTRADICTION: NONE 或 YES",
			"=== END LANE VERDICT ===",
			"",
			"自洽性由编排器硬判：PASS 配任何 B 行、FAIL 不写 B 行、BLOCKERS 数与 B 行数不等、块不在最末尾 —— 都判非法并原样退回下一轮。",
			"MAP_CONTRADICTION: YES 只在「施工方无法自行抉择的地图/决议矛盾」时使用：每 Lane 只允许触发一次 oracle 裁决，且必须把矛盾原文写清楚。",
			"",
			"## 交回（这条消息本身就是交回物）",
			"把报告写成你的**最后一条消息**（≤100 行）：裁决理由、逐条实测、缺陷清单。**最后一段**是上面那个机器块。",
			"不要只返回一段摘要、把机器块留在报告文件里 —— 编排器读的是这条消息。",
		])
		.join("\n");
}

function oracleTask(lane, reviewText) {
	return [
		"你是本图的架构裁判（只读；不改码、不提交、不建 worktree）。",
		"施工者在本票遇到**它无法自行抉择**的地图/决议矛盾，需要一份可执行的裁决。",
		"",
		"## 直读",
		"1. wayfinder 技能：" + SKILL,
		"2. 地图：" + MAP_REFS.join(" / ") + "；本票 " + lane.ticket + "（description + 全部评论）；矛盾涉及哪张已关票就直读那张的 Resolution。",
		"3. 施工简报：" + lane.briefPath,
		"",
		"## 裁决纪律",
		"- 依据「代码与已批准决议才是地图的目的」给出**唯一**裁决，并写明被否决的选项与它的代价。",
		"- 裁决必须可直接执行：改哪个文件、改哪条约束、要不要新开或关闭工单。",
		"- 不得为了让施工通过而放宽安全 / 历史 / 披露 / 版本语义。",
		"",
		"## 留痕",
		"用 onedev_comment 把裁决写到 " + lane.ticket + "（≤40 行，含被否决选项）。",
		"",
		"## 交回（这条消息本身就是交回物）",
		"把裁决写成你的**最后一条消息**（≤40 行），最后一段是下面这个机器块。不要只返回摘要。",
		"",
		"## 机器块（最后一段）",
		HARNESS_NOTE,
		"=== ORACLE RULING ===",
		"CONTINUE: YES 或 NO",
		"=== END ORACLE RULING ===",
		"CONTINUE: NO 表示施工方不得继续（必须先由用户改地图或改票面）。解析不出这一行，编排器按停处理，不猜。",
		"",
		"## 矛盾原文（reviewer 判词全文）",
		reviewText,
	].join("\n");
}

function preflightTask() {
	const laneLines = lanes.map((lane) => "- " + lane.ticket + " · 分支 " + lane.branch + " · 工作树 " + lane.cwd);
	return [
		"你是只读预检（**不写任何文件**，不建 worktree，不提交，不改工单）。本预检是 advisory：你不阻断派发，只出报告。",
		"",
		"## 工作树",
	].concat(laneLines).concat([
		"",
		"## 逐项核对（每条给出实测命令与输出摘要）",
		"1. 每个工作树：`git -C <cwd> status --porcelain` 必须为空；`git -C <cwd> rev-parse --abbrev-ref HEAD` 必须等于声明分支。",
		"2. 集成工作树 " + integrate.cwd + "：`git status --porcelain` 为空且分支为 " + integrate.branch + "。",
		"3. 基线只按**共同祖先**判：`git merge-base <laneA> <laneB>` 与集成树基线一致即可。",
		"   **HEAD 不要求相等**（各 Lane 会各自累积多轮提交）；HEAD 不同就报 merge-base 与两侧领先提交数，不得据此判 BLOCKED。",
		"4. 直读两票 description，列出**预测写域**（文件/目录），判断两 Lane 是否有重叠；重叠照样报（脚本按序执行，重叠不是阻断，但宿主需要知道）。",
		"5. 环境前置：`podman ps` 里存在 `lm-p5-snapdb`；`/mnt/tmp/p5/instance.env` 存在（只报存在，**不要打印内容**）；两 Lane 的证据目录可写。",
		"6. `printenv LM_P5_THAW` 必须为空（不得设解冻）。",
		"",
		"## 交回（这条消息本身就是交回物）",
		"把预检报告写成你的**最后一条消息**（≤60 行），最后一段是下面这个机器块。不要只返回摘要。",
		"",
		"## 机器块（最后一段）",
		HARNESS_NOTE,
		"=== PREFLIGHT ===",
		"STATE: READY 或 BLOCKED",
		"BASE: <40 位 sha>",
		"REASON: <一句话；BLOCKED 时逐项点名不满足项>",
		"OVERLAP: NONE 或 <文件/目录列表>",
		"=== END PREFLIGHT ===",
	]).join("\n");
}

function integrateTask(laneOutcomes) {
	const branchOf = (id) => {
		const lane = laneOutcomes.filter((item) => item.id === id)[0];
		return lane === undefined ? { branch: "lane/" + id, ticket: "<票号>" } : lane;
	};
	return [
		"你是**合流执行者**（集成工作树唯一写者；只做合流与门禁，不做任何业务改动、不 push、不碰主仓）。",
		"",
		"## 集成工作树",
		integrate.cwd + "（分支 " + integrate.branch + "）",
		"",
		"## 前置（任一不满足 ⇒ 报 CONFLICT_STOP，不要动手）",
		"1. `git status --porcelain` 为空；2. `git rev-parse HEAD` 记为 PRE。",
		"3. 待合入分支各自工作树干净：" + laneOutcomes.map((item) => item.branch + " @ " + item.cwd).join(" ； "),
		"4. 每个 Lane 的最终判词（合并前逐个 read，最后一行裁决必须是 PASS；不是就 CONFLICT_STOP）：",
		laneOutcomes.map((item) => "   - " + item.id + " → " + item.review).join("\n"),
		"",
		"## 合流（按声明顺序，逐个 `git merge --no-ff`）——合流信息**必须带票号**（下游闸按它判定「已合入」）",
		integrate.order
			.map((id) => {
				const lane = branchOf(id);
				return "- `git merge --no-ff " + lane.branch + " -m 'merge " + lane.branch + ": <一句话> (" + lane.ticket + ")'`";
			})
			.join("\n"),
		"",
		"若某分支本就在该树上（`Already up to date`），记一笔并继续：这不冲突，也不是失败。",
		"冲突解算只做**并集式最小解算**（例如注册表两侧条目都保留、两边注释都留），不得为了让树变绿而删断言、放宽守卫或改判据。",
		"语义冲突（两边对同一事实给出不同结论）⇒ 立即停手，报 CONFLICT_STOP 并附冲突原文，不要自己选一个。",
		"",
		"## 合流后门禁（一次，完整跑完）",
		"门禁日志必须**自绑定**：跑门禁前先把 `########## HEAD=$(git rev-parse HEAD) DIRTY=$(git status --porcelain | wc -l) START=<iso8601> ##########` 写成日志首行。",
		integrate.gate,
		"完整日志写 " + integrate.evidenceDir + "/integrate-gate.log（不要贴进报告）。",
		"门禁红 ⇒ 报 GATE_RED + 首个失败用例 + 红腿 rc；**不要回滚**（集成树是证据，回滚由宿主决定）。",
		"",
		"## 裁决行（必须出现在你最后一条消息里）",
		"至少一行 `STATE: OK` / `STATE: GATE_RED` / `STATE: CONFLICT_STOP`（行首锚定，中文散文不算）；写成下面这个块更好。",
		"=== INTEGRATION ===",
		"STATE: OK 或 GATE_RED 或 CONFLICT_STOP",
		"PRE: <sha>",
		"POST: <sha>",
		"E2E_REGISTRY: <注册的 --test 目标数>",
		"GATE: <fmt/clippy/test/e2e 各自 rc 与终局计数>",
		"=== END INTEGRATION ===",
		"",
		"## 交回（这条消息本身就是交回物）",
		"把合流报告写成你的**最后一条消息**（≤40 行），**最后一段**是上面那个机器块。不要只返回摘要。",
	].join("\n");
}

function auditTask(laneOutcomes, integration) {
	return [
		"你是**合流树的 fresh 组合审查者**（只读；不改码、不提交、不重跑门禁）。",
		"单 Lane PASS 不等于组合 PASS：这一关只验凭证与组合语义。",
		"",
		"## 对象",
		integrate.cwd + "（分支 " + integrate.branch + "，PRE=" + integration.pre + "，POST=" + integration.post + "）",
		"",
		"## 必查（逐条给 文件:行 证据）",
		"1. 每个 Lane 的最终 reviewer 报告在合并树里是否仍成立：" + laneOutcomes.map((item) => item.review).join(" ； "),
		"   —— 报告点名的文件/行为在合并树上是否还在，有没有被合流解算悄悄改掉。",
		"2. 门禁日志 " + integrate.evidenceDir + "/integrate-gate.log：HEAD 是否等于 POST、四腿 rc 是否全 0、计数是否与树自洽（e2e 注册表数、冻结件条数）。",
		"3. 票面 Acceptance 逐条点名：哪些被满足、哪条没有凭证。",
		"4. 组合缺口：A 的产出 → B 的消费是否有人接线（历史 C-2 类：两票各自 PASS，但中间的消费点无人覆盖）。",
		"5. 零漂移：合并解算有没有引入第三种来源、有没有放宽既有守卫、有没有把冻结件挪出清单。",
		"",
		"## 输出",
		"报告写到 " + audit.reportPath + "（必须用 write 落盘）。",
		"",
		"## 交回（这条消息本身就是交回物）",
		"把组合审查报告写成你的**最后一条消息**（≤80 行），最后一段是机器块。不要只返回摘要。",
		"",
		"## 机器块（最后一段，格式与 Lane 裁决相同）",
		HARNESS_NOTE,
		"=== LANE VERDICT ===",
		"VERDICT: PASS 或 FAIL",
		"BLOCKERS: <整数；PASS 必须为 0>",
		"B1: <file:line — 原因 (修法)>",
		"MAP_CONTRADICTION: NONE 或 YES",
		"=== END LANE VERDICT ===",
	].join("\n");
}

// ============================== §5 Stage 0：只读预检（advisory）==============================
const preflightOutcome = await attempt("preflight", {
	key: "preflight",
	label: "Preflight lanes and base",
	agent: "scout",
	cwd: preflight.cwd,
	task: taskText(preflightTask(), "preflight"),
});
const preflightResult = preflightOutcome.ok && preflightOutcome.result.ok === true
	? parsePreflight(outputOf(preflightOutcome.result))
	: { advisory: true, state: "CALL_FAILED", base: "", reason: preflightOutcome.ok ? "preflight 子代理未正常结束（ok=false）" : preflightOutcome.error, overlap: "UNKNOWN" };
emit("preflight", preflightResult);

// ============================== §6 Stage 1：每 Lane 有界循环 ==============================
// Lane 之间串行：一个 cwd 一个写者，也避开共用 ArangoDB 的 e2e 相互干扰。
const laneStates = lanes.map((spec) => {
	const firstRound = spec.startRound === undefined ? 1 : spec.startRound;
	const reviewed = spec.reviewed !== null && typeof spec.reviewed === "object" && typeof spec.reviewed.reviewPath === "string";
	return {
		spec,
		status: reviewed ? "REVIEWED_PASS" : "ACTIVE",
		round: firstRound - 1,
		firstRound,
		lastRound: firstRound + maxRounds - 1,
		verdict: reviewed ? "PASS" : "NOT_RUN",
		reason: "",
		reviewText: "",
		carryPath: typeof spec.carryReviewPath === "string" ? spec.carryReviewPath : "",
		finalReview: reviewed ? spec.reviewed.reviewPath : "",
		blockers: [],
		oracleUsed: false,
		oracleRuling: "",
		history: reviewed ? [{ round: firstRound - 1, verdict: "PASS", blockers: 0, reason: "宿主移交：" + spec.reviewed.reviewPath }] : [],
	};
});

for (const lane of laneStates) {
	// 已移交的绿 Lane 不进循环：它的最终判词已在盘上，重建它只是烧一轮。
	if (lane.status !== "ACTIVE") continue;

	for (let round = lane.firstRound; round <= lane.lastRound; round += 1) {
		lane.round = round;
		const carry = {
			reviewText: lane.reviewText,
			verdict: lane.verdict,
			reason: lane.reason,
			blockers: lane.blockers,
			carryPath: round === lane.firstRound ? lane.carryPath : "",
			oracleRuling: lane.oracleRuling,
			firstRound: lane.firstRound,
			lastRound: lane.lastRound,
		};
		emit("lane-round-start", { lane: lane.spec.id, round, lastRound: lane.lastRound, carriedBlockers: lane.blockers.length });

		const worker = settle("worker", await attempt(lane.spec.id + ".worker.r" + round, {
			key: lane.spec.id + ".worker.r" + round,
			label: "Construct " + lane.spec.id + " round " + round,
			agent: "worker",
			cwd: lane.spec.cwd,
			task: taskText(workerTask(lane.spec, round, carry), "worker"),
		}));
		if (worker.failed) {
			lane.status = "WORKER_FAILED";
			lane.reason = worker.error;
			lane.history.push({ round, verdict: "WORKER_FAILED", blockers: 0 });
			emit("lane-round-end", { lane: lane.spec.id, round, status: lane.status });
			break;
		}

		const reviewer = settle("reviewer", await attempt(lane.spec.id + ".reviewer.r" + round, {
			key: lane.spec.id + ".reviewer.r" + round,
			label: "Review " + lane.spec.id + " round " + round,
			agent: "reviewer",
			cwd: lane.spec.cwd,
			task: taskText(reviewerTask(lane.spec, round, worker.text, carry), "reviewer"),
		}));
		if (reviewer.failed) {
			lane.status = "REVIEWER_FAILED";
			lane.reason = reviewer.error;
			lane.history.push({ round, verdict: "REVIEWER_FAILED", blockers: 0 });
			emit("lane-round-end", { lane: lane.spec.id, round, status: lane.status });
			break;
		}

		const parsed = parseLaneVerdict(reviewer.text);
		lane.history.push({ round, verdict: parsed.ok ? parsed.verdict : "INVALID", blockers: parsed.blockers.length, reason: parsed.reason, source: parsed.source });
		emit("lane-round-end", { lane: lane.spec.id, round, verdict: parsed.ok ? parsed.verdict : "INVALID", blockers: parsed.blockers.length });

		if (parsed.ok && parsed.verdict === "PASS") {
			// PASS 必须清掉上一轮的阻断项：报告里「PASS + blockers>0」会让人分不清「这轮清了」与「这轮没看」。
			Object.assign(lane, { status: "REVIEWED_PASS", verdict: "PASS", reason: "", reviewText: reviewer.text, blockers: [] });
			break;
		}

		// 熔断只在有**阻断项原文**时成立：frontmatter 只有一个计数，同计数不等于同缺陷。
		if (parsed.ok && parsed.source === "block" && lane.blockers.length > 0 && sameBlockerSet(lane.blockers, parsed.blockers)) {
			Object.assign(lane, { status: "STALLED", reason: "同一组阻断项连续两轮完全一致（N≥2 熔断）", reviewText: reviewer.text, blockers: parsed.blockers });
			break;
		}

		if (round >= lane.lastRound) {
			Object.assign(lane, {
				status: parsed.ok ? "CAPPED" : "CAPPED_INVALID",
				reason: parsed.ok ? "已达 maxRounds 仍非 PASS" : "已达 maxRounds 且末轮机器块非法：" + parsed.reason,
				reviewText: reviewer.text,
				blockers: parsed.blockers,
			});
			break;
		}

		Object.assign(lane, {
			reviewText: reviewer.text,
			blockers: parsed.blockers,
			verdict: parsed.ok ? parsed.verdict : "INVALID",
			reason: parsed.ok ? "" : parsed.reason,
		});

		if (parsed.ok && parsed.contradiction === "YES" && lane.oracleUsed === false) {
			lane.oracleUsed = true;
			const oracle = settle("oracle", await attempt("oracle." + lane.spec.id + ".r" + round, {
				key: "oracle." + lane.spec.id + ".r" + round,
				label: "Rule map contradiction " + lane.spec.id + " round " + round,
				agent: "oracle",
				cwd: lane.spec.cwd,
				task: taskText(oracleTask(lane.spec, reviewer.text), "oracle"),
			}));
			if (oracle.failed) {
				Object.assign(lane, { status: "ORACLE_FAILED", reason: oracle.error });
				break;
			}
			const ruling = parseOracle(oracle.text);
			emit("oracle-ruling", { lane: lane.spec.id, round, continue: ruling.continue });
			lane.oracleRuling = oracle.text;
			if (!ruling.ok) {
				Object.assign(lane, { status: "ORACLE_UNPARSED", reason: "oracle 未给出可解析的 CONTINUE: YES|NO 裁决行" });
				break;
			}
			if (ruling.continue === "NO") {
				Object.assign(lane, { status: "BLOCKED_CONTRADICTION", reason: "oracle 裁决 CONTINUE: NO —— 必须先由用户改地图，施工方不得继续" });
				break;
			}
		}
	}
	if (lane.status === "ACTIVE") lane.status = "CAPPED";
}

// ============================== §7 Stage 2/3：合流 + 组合审查 ==============================
// 只有全部 Lane 真 PASS 才合流；合流树门禁红不回滚（它是证据）。
const allPassed = laneStates.length > 0 && laneStates.every((lane) => lane.status === "REVIEWED_PASS");
let integration = { attempted: false, ok: false, state: "SKIPPED", pre: "", post: "", source: "none" };
let auditResult = { attempted: false, ok: false, verdict: "NOT_RUN", blockers: [], reason: "", source: "none" };

if (allPassed) {
	const outcomes = laneStates.map((lane) => ({
		id: lane.spec.id,
		ticket: lane.spec.ticket,
		branch: lane.spec.branch,
		cwd: lane.spec.cwd,
		review: lane.finalReview === "" ? reviewReport(lane.spec, lane.round) : lane.finalReview,
	}));
	const merge = settle("integrate", await attempt("integrate", {
		key: "integrate",
		label: "Merge lanes into " + integrate.branch,
		agent: "worker",
		cwd: integrate.cwd,
		task: taskText(integrateTask(outcomes), "integrate"),
	}));
	if (merge.failed) {
		integration = { attempted: true, ok: false, state: "CALL_FAILED", pre: "", post: "", source: "none" };
	} else {
		integration = parseIntegration(merge.text);
		integration.attempted = true;
		if (integration.pre.length === 0 && preflightResult.base.length > 0) integration.pre = preflightResult.base;
	}
	emit("integration-end", { state: integration.state, post: integration.post });

	if (integration.ok) {
		const reviewed = settle("audit", await attempt("audit", {
			key: "audit",
			label: "Audit combined tree",
			agent: "reviewer",
			cwd: integrate.cwd,
			task: taskText(auditTask(outcomes, integration), "audit"),
		}));
		if (reviewed.failed) {
			auditResult = { attempted: true, ok: false, verdict: "REVIEWER_FAILED", blockers: [], reason: reviewed.error, source: "none" };
		} else {
			const parsedAudit = parseLaneVerdict(reviewed.text);
			auditResult = {
				attempted: true,
				ok: parsedAudit.ok && parsedAudit.verdict === "PASS",
				verdict: parsedAudit.ok ? parsedAudit.verdict : "INVALID",
				blockers: parsedAudit.blockers,
				reason: parsedAudit.reason,
				source: parsedAudit.source,
			};
		}
		emit("audit-end", { verdict: auditResult.verdict });
	}
}

let status = "BLOCKED";
if (allPassed && integration.ok && auditResult.ok) status = "DELIVERED";

return {
	status,
	preflight: preflightResult,
	lanes: laneStates.map((lane) => ({
		id: lane.spec.id,
		ticket: lane.spec.ticket,
		branch: lane.spec.branch,
		cwd: lane.spec.cwd,
		status: lane.status,
		rounds: lane.round,
		verdict: lane.verdict,
		blockers: lane.blockers.length,
		reason: lane.reason,
		oracleUsed: lane.oracleUsed,
		oracleRulingReturned: lane.oracleRuling.length > 0,
		history: lane.history,
		finalReview: lane.finalReview === "" ? reviewReport(lane.spec, lane.round) : lane.finalReview,
	})),
	integration,
	audit: auditResult,
	evidence: {
		integrateGateLog: integrate.evidenceDir + "/integrate-gate.log",
		auditReport: audit.reportPath,
	},
	authority: "脚本只保证顺序、熔断、合流前置与组合审查；PASS 是否成立以各轮 reviewer 原文与宿主抽查为准",
};
