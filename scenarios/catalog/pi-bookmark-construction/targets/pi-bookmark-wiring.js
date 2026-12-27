/**
 * pi-bookmark 接线施工载体（地图 pi-bookmark#1 · 施工票 #32 注意力标尺运行时接线）。
 * 形状：#32 施工 ⇄ 评审 → 串行合流+close → 整图意图审查 ⇄ 修复 lane。
 * 纪律：worker = 直读工单 + 施工 + 全量门禁 + 生产路径可执行证据；
 *       reviewer = 只做凭证验伪 / 偏离 / 意图对齐，不重跑全量门禁；
 *       合流 delegate = 串行单写者（merge --no-ff + 全量门禁 + OneDev close）。
 * 只用 runs.run / Promise 链 / top-level await；禁 model / timeoutMs；禁嵌套 async。
 *
 * args: { runTag, session: { repoCwd, laneRoot, evidenceRoot, integrateBranch, gateCmd } }
 */

const s = (args && args.session) || {};
const runTag = args && args.runTag ? String(args.runTag) : "pb3";
const repo = String(s.repoCwd || "");
const laneRoot = String(s.laneRoot || "");
const evRoot = String(s.evidenceRoot || "");
const integrateBranch = String(s.integrateBranch || "main");
const gateCmd = String(s.gateCmd || "npm run gate");

if (repo.charAt(0) !== "/" || laneRoot.charAt(0) !== "/" || evRoot.charAt(0) !== "/") {
	return {
		ok: false,
		stage: "validate",
		error: "args.session.{repoCwd,laneRoot,evidenceRoot} 必须是绝对路径",
	};
}

const MAX_ROUNDS = 2;
const wiringDir = laneRoot + "/pb-wiring";
const repairDir = laneRoot + "/pb-repair";

function txt(res) {
	return res && typeof res.output === "string" ? res.output : "";
}
function verdictOf(text) {
	const lines = String(text || "").split("\n");
	let inFence = false;
	for (let i = 0; i < lines.length; i += 1) {
		const line = lines[i];
		if (/^[ \t]*(```|~~~)/.test(line)) {
			inFence = !inFence;
			continue;
		}
		if (inFence) continue;
		const m = line.replace(/^[ \t]+/, "").match(/^VERDICT[ \t]*[:：][ \t]*([A-Za-z]+)/i);
		if (m) return String(m[1]).toUpperCase();
	}
	return "";
}
function mergeStatusOf(text) {
	const lines = String(text || "").split("\n");
	let inFence = false;
	for (let i = 0; i < lines.length; i += 1) {
		const line = lines[i];
		if (/^[ \t]*(```|~~~)/.test(line)) {
			inFence = !inFence;
			continue;
		}
		if (inFence) continue;
		const m = line.replace(/^[ \t]+/, "").match(/^MERGE[ \t]*[:：][ \t]*([A-Za-z_]+)/i);
		if (m) return String(m[1]).toUpperCase();
	}
	return "";
}
function hasAbort(text) {
	return /^[ \t]*ABORT[ \t]*[:：]/m.test(String(text || ""));
}
function safeRun(key, opts) {
	let p;
	try {
		p = runs.run(key, opts);
	} catch (e) {
		return Promise.resolve({ ok: false, error: String((e && e.message) || e) });
	}
	return Promise.resolve(p).then(
		function (r) {
			return r || { ok: false, error: "empty-result" };
		},
		function (e) {
			return { ok: false, error: String((e && e.message) || e) };
		}
	);
}

// ---- 任务书 ---------------------------------------------------------------------------
function work32Task(round) {
	return [
		"【施工 · wiring lane · 第 " + round + " 轮】pi-bookmark#32 — 注意力标尺运行时接线（32 条债务销账 + 判读口径收口）",
		"cwd: " + wiringDir + "（branch feat/pb-wiring）  runTag: " + runTag,
		"写集：src/**、test/**、docs/wiring-debt.md；既有 census 的断言规则不得改（只可同步 REGISTERED_CONSUMERS / FACT_SYMBOLS 登记数据）；不得删弱既有断言。",
		"【硬纪律】",
		'1) 直读工单：`onedev_issue({action:"get", ref:"pi-bookmark#32", include:"description"})`；先 `onedev_issue({action:"claim", ref:"pi-bookmark#32"})`；依据评论 `onedev_comment({action:"list", ref:"pi-bookmark#32"})`；读 docs/wiring-debt.md 与判据源 pi-bookmark#16（#14027 / #14028）· #31（#14052）· #22 · #21/#23 票面。票面 Done when = 唯一事实源。',
		"2) node_modules 缺失先 `npm install --no-audit --no-fund`；开工前 `git merge --no-edit " + integrateBranch + "`（冲突 ⇒ abort + 首行 `ABORT:` 停手）。",
		"3) 双轨 TDD：先可编译红测试实测红，再最小实现转绿；不得删/放宽断言、吞异常、静默 SKIP；变异须真红。",
		"4) 全量门禁唯一执行者：`" + gateCmd + "`（build→check→test→check:deep）全绿并贴退出码与汇总行。",
		"5) 生产路径可执行证据：真实入口（hook / command / tool / 注入块）命令 + 退出码 + 输出摘要，落 " + evRoot + "/wiring/32/evidence/。",
		"6) 关键口径（不得自创）：waterLevel(ctx.getContextUsage())、T = p + g·(1−p)·noul、CUSUM e=0.5−noul · D≥0.5 → 升档、空回填前置拦截（只漏验收放过）、未配置/不可用不动水位不推档位；emitSignal 单一出口；bookmark_recall 工具面判读 = classifyRecall 链（回执 {一致, 不一致} 形状不变）；债务夹具 DECLARED_RUNTIME_DEBT → WIRED_RUNTIME（32 → 0 双向对账）。",
		'7) 完成即：`git add -A && git commit -m "pi-bookmark#32: <一句话>"`（一个 commit；禁 push、禁 merge 到 ' + integrateBranch + '）；`onedev_comment({action:"add", ref:"pi-bookmark#32", content:"<≤20 行事实>"})`；同内容写 ' + evRoot + "/wiring/32/context.md；不要关票。",
	].join("\n");
}

function review32Task(round) {
	return [
		"【评审 · wiring lane · 第 " + round + " 轮】pi-bookmark#32",
		"cwd: " + wiringDir + "  runTag: " + runTag,
		"你是 fresh 只读评审（reviewer）。只做三件：",
		"① 凭证验伪：读 " + evRoot + "/wiring/32/context.md 与 evidence，核对证据真伪（可复算、无空跑假绿）。",
		"② 偏离：`git show --stat HEAD` ⊆ 写集（src/**、test/**、docs/wiring-debt.md）；既有断言未被删弱；census 改动仅为登记数据。",
		"③ 意图对齐：票面 Done when 逐条对照生产调用链落点（file:line）；#14052/#14027/#14028 口径逐条核对（窗口式 / CUSUM / 空回填拦截 / 未配置态 / emitSignal 单一出口 / bookmark_recall → classifyRecall 链）。",
		"禁重跑全量门禁（build→check→test→check:deep 四步链）；只可定向单测、grep、node 探针。禁改任何文件，禁 OneDev 写操作。",
		"首行必须写 `VERDICT: PASS` 或 `VERDICT: FAIL`；FAIL 附缺陷清单（file:line + 复现命令）。",
	].join("\n");
}

function merge32Task() {
	return [
		"【串行合流 · pi-bookmark#32】cwd: " + repo + "（" + integrateBranch + "；本刻唯一写者）",
		"前置：`git status --porcelain` 必须 0 行；记 PRE=$(git rev-parse HEAD)。",
		'1) `git merge --no-ff feat/pb-wiring -m "merge(pi-bookmark#32): 注意力标尺运行时接线（32 债务销账 + 判读口径收口）"`；冲突 ⇒ `git merge --abort` + 首行 `MERGE: CONFLICT` 停。',
		"2) 合并态跑 `" + gateCmd + "`；红 ⇒ `git reset --hard $PRE` + 首行 `MERGE: GATE_RED` + `ROLLBACK: $PRE` 停。",
		'3) 绿 ⇒ 回读 HEAD；`onedev_comment({action:"add", ref:"pi-bookmark#32", content:"<≤20 行：评审 PASS + 合流 HEAD + gate 退出码>"})` 然后 `onedev_issue({action:"close", ref:"pi-bookmark#32"})`。',
		"4) 首行必须裸写 `MERGE: OK`（或 CONFLICT / GATE_RED）；并写 `HEAD=<sha>`、`ROLLBACK_POINT=$PRE`、`GATE_EXIT=<n>` 各一行。",
		"禁：push、改判据、顺手重构、越界改文件。",
	].join("\n");
}

function mapReviewTask(round) {
	return [
		"【整图意图偏离审查 · pi-bookmark#1 · 第 " + round + " 轮】",
		"cwd: " + repo + "（" + integrateBranch + " 已合入全部施工票）  runTag: " + runTag,
		"读地图 `pi-bookmark#1` 正文（Destination / Notes / Decisions so far / Out of scope）与全部施工票（#18–#32）的正文与评论。",
		"查四类：① Done when 被偷换/弱化 ② 承诺蒸发 ③ 跨票判据漂移 ④ Out of scope 越界。",
		"只读；禁改文件；禁重跑全量门禁（只可定向命令复核）。",
		"首行必须写 `VERDICT: PASS` 或 `VERDICT: FAIL`；FAIL 给 blocker / watch 分级 + file:line。",
	].join("\n");
}

function mapRepairTask(round) {
	return [
		"【整图意图偏离修复 lane · 第 " + round + " 轮】",
		"cwd: " + repairDir + "（branch feat/pb-repair）  runTag: " + runTag,
		"node_modules 缺失先 `npm install --no-audit --no-fund`；先 `git merge --no-edit " + integrateBranch + "`（冲突 ⇒ abort + `ABORT:` 停手）。",
		"读审查报告 " + evRoot + "/wiring-map-review-r" + round + ".md 的 blocker 清单逐条修；只修偏离，不加功能、不扩 scope。",
		"修完 `" + gateCmd + "` 全绿并贴退出码；一个 commit；不 push、不 merge 到 " + integrateBranch + "。",
	].join("\n");
}

function mergeTaskGeneric(ticket, branch, title, commentRef) {
	return [
		"【串行合流 · pi-bookmark#" + ticket + "】cwd: " + repo + "（" + integrateBranch + "；本刻唯一写者）",
		"前置：`git status --porcelain` 必须 0 行；记 PRE=$(git rev-parse HEAD)。",
		'1) `git merge --no-ff ' + branch + ' -m "' + title + '"`；冲突 ⇒ `git merge --abort` + 首行 `MERGE: CONFLICT` 停。',
		"2) 合并态跑 `" + gateCmd + "`；红 ⇒ `git reset --hard $PRE` + 首行 `MERGE: GATE_RED` + `ROLLBACK: $PRE` 停。",
		'3) 绿 ⇒ 回读 HEAD；若 `commentRef` 非空 → `onedev_comment({action:"add", ref:"' + (commentRef || "pi-bookmark#32") + '", content:"<≤20 行：评审 PASS + 合流 HEAD + gate 退出码>"})`；`onedev_issue({action:"close", ref:"pi-bookmark#' + ticket + '"})`。',
		"4) 首行必须裸写 `MERGE: OK`（或 CONFLICT / GATE_RED）；并写 `HEAD=<sha>`、`ROLLBACK_POINT=$PRE`、`GATE_EXIT=<n>` 各一行。",
		"禁：push、改判据、顺手重构、越界改文件。",
	].join("\n");
}

function repairMergeTask(label, title) {
	return [
		"【串行合流 · 修复 lane · " + label + "】cwd: " + repo + "（" + integrateBranch + "）",
		"前置 `git status --porcelain` 0 行；记 PRE=$(git rev-parse HEAD)。",
		'1) `git merge --no-ff feat/pb-repair -m "' + title + '"`；冲突 ⇒ abort + `MERGE: CONFLICT` 停。',
		"2) 合并态 `" + gateCmd + "`；红 ⇒ reset --hard $PRE + `MERGE: GATE_RED` 停。",
		"3) 绿 ⇒ 首行裸写 `MERGE: OK`，写 `HEAD=<sha>`、`GATE_EXIT=<n>`。",
	].join("\n");
}

// ---- 流程 -----------------------------------------------------------------------------
function work32Loop(round) {
	return safeRun("pb3-32-work-r" + round, {
		agent: "worker",
		cwd: wiringDir,
		task: work32Task(round),
		output: evRoot + "/wiring/32/worker.md",
		label: "work pi-bookmark#32",
	}).then(function (w) {
		if (!w || w.ok !== true) return { ok: false, stage: "32-work", round: round };
		if (hasAbort(txt(w))) return { ok: false, stage: "32-abort", round: round };
		return safeRun("pb3-32-review-r" + round, {
			agent: "reviewer",
			cwd: wiringDir,
			task: review32Task(round),
			output: evRoot + "/wiring/32/review-r" + round + ".md",
			label: "review pi-bookmark#32 r" + round,
		}).then(function (r) {
			if (!r || r.ok !== true) return { ok: false, stage: "32-review", round: round };
			const v = verdictOf(txt(r));
			if (v === "PASS") return { ok: true, round: round };
			if (round >= MAX_ROUNDS) return { ok: false, stage: "32-review-fail", round: round, verdict: v };
			return work32Loop(round + 1);
		});
	});
}

function merge32() {
	return safeRun("pb3-32-merge", {
		agent: "delegate",
		cwd: repo,
		task: mergeTaskGeneric(32, "feat/pb-wiring", "merge(pi-bookmark#32): 注意力标尺运行时接线（32 债务销账 + 判读口径收口）", "pi-bookmark#32"),
		output: evRoot + "/wiring/32/merge.md",
		label: "merge pi-bookmark#32",
	}).then(function (m) {
		if (!m || m.ok !== true) return { ok: false, reason: "merge-failed" };
		const st = mergeStatusOf(txt(m));
		return { ok: st === "OK", reason: st === "OK" ? "" : "merge-" + (st || "unparsed") };
	});
}

function mapLoop(round) {
	return safeRun("pb3-map-review-r" + round, {
		agent: "reviewer",
		cwd: repo,
		task: mapReviewTask(round),
		output: evRoot + "/wiring-map-review-r" + round + ".md",
		label: "map-review r" + round,
	}).then(function (r) {
		if (!r || r.ok !== true) return { ok: false, stage: "map-review", round: round };
		const v = verdictOf(txt(r));
		if (v === "PASS") return { ok: true, status: "DONE", verdict: "PASS", round: round };
		if (round >= MAX_ROUNDS) return { ok: false, status: "MAP_REVIEW_FAIL", verdict: v, round: round };
		return safeRun("pb3-map-repair-r" + round, {
			agent: "worker",
			cwd: repairDir,
			task: mapRepairTask(round),
			output: evRoot + "/wiring-map-repair-r" + round + ".md",
			label: "map-repair r" + round,
		}).then(function (w) {
			if (!w || w.ok !== true) return { ok: false, status: "MAP_REPAIR_FAILED", round: round };
			if (hasAbort(txt(w))) return { ok: false, status: "MAP_REPAIR_ABORT", round: round };
			return safeRun("pb3-map-merge-r" + round, {
				agent: "delegate",
				cwd: repo,
				task: repairMergeTask("map r" + round, "fix(map r" + round + "): 整图意图偏离修复"),
				output: evRoot + "/wiring-map-merge-r" + round + ".md",
				label: "map-repair-merge r" + round,
			}).then(function (m) {
				if (!m || m.ok !== true || mergeStatusOf(txt(m)) !== "OK") {
					return { ok: false, status: "MAP_REPAIR_MERGE_FAILED", round: round };
				}
				return mapLoop(round + 1);
			});
		});
	});
}

const trail = [];

const t32 = await work32Loop(1);
trail.push({ step: "ticket32", ok: t32.ok === true, round: t32.round || 0, stage: t32.stage || "" });
if (!t32.ok) return { ok: false, status: "HALTED", runTag: runTag, trail: trail };

const m32 = await merge32();
trail.push({ step: "merge32", ok: m32.ok === true, reason: m32.reason || "" });
if (!m32.ok) return { ok: false, status: "HALTED", runTag: runTag, trail: trail };

const map = await mapLoop(1);
trail.push({ step: "map-review", ok: map.ok === true, round: map.round || 0, status: map.status || "" });

return {
	ok: map.ok === true,
	status: map.ok === true ? "DONE" : "HALTED",
	runTag: runTag,
	map: map,
	trail: trail,
};
