/**
 * smoke-5bugs · pi-inject 两道 Bug 票并行施工载体
 * 票：#60 severity="info" 合法却被判非法 / #61 诊断未接 pi-log-hub
 * 形状：2 条 worker lane 并行（各自 claim + 施工 + 全量门禁 + 生产路径证据）→ 串行合流 + 全量门禁
 *       → fresh reviewer 子地图意图偏离审查 ⇄ 修复 lane（有界轮次，复用同一 repair worktree）。
 * 只使用 runs.all / runs.run / Promise 链 / top-level await；禁 model / timeoutMs / runs.lanes；禁嵌套 async。
 * args: { runTag, session: { project, repoCwd, laneRoot, evidenceRoot, integrateBranch, gateCmd } }
 */

const s = (args && args.session) || {};
const runTag = args && args.runTag ? String(args.runTag) : "pij5";
const project = String(s.project || "pi-inject");
const repo = String(s.repoCwd || "");
const laneRoot = String(s.laneRoot || "/mnt/tmp/lanes");
const evRoot = String(s.evidenceRoot || "");
const integrateBranch = String(s.integrateBranch || "main");
const gateCmd = String(s.gateCmd || "npm run gate");

if (repo.charAt(0) !== "/" || evRoot.charAt(0) !== "/") {
	return { ok: false, stage: "validate", error: "args.session.{repoCwd,evidenceRoot} 必须是绝对路径" };
}

const MAX_ROUNDS = 2;
const TICKETS = [
	{ n: 60, dir: laneRoot + "/pij5-60", branch: "lane/pij5-60", brief: "severity:\"info\" 是类型合法值却不在 registry 白名单，每次注册打 TUI diag；白名单以类型为单一事实源补齐" },
	{ n: 61, dir: laneRoot + "/pij5-61", branch: "lane/pij5-61", brief: "diag/diagError 直写 console.warn/console.error；接 pi-log-hub（createExtensionLogger source=pi-inject）+ peerDeps，diag 形状保形" },
];
const MERGE_ORDER = [61, 60];
const repairDir = laneRoot + "/pij5-repair";
const repairBranch = "lane/pij5-repair";

function txt(res) {
	return res && typeof res.output === "string" ? res.output : "";
}
function scanLine(text, re) {
	const lines = String(text || "").split("\n");
	let inFence = false;
	for (let i = 0; i < lines.length; i += 1) {
		const line = lines[i];
		if (/^[ \t]*(```|~~~)/.test(line)) {
			inFence = !inFence;
			continue;
		}
		if (inFence) continue;
		const m = line.replace(/^[ \t]+/, "").match(re);
		if (m) return String(m[1]).toUpperCase();
	}
	return "";
}
function verdictOf(text) {
	return scanLine(text, /^VERDICT[ \t]*[:：][ \t]*([A-Za-z]+)/i);
}
function mergeStatusOf(text) {
	return scanLine(text, /^MERGE[ \t]*[:：][ \t]*([A-Za-z_]+)/i);
}
function ticketVerdicts(text) {
	const out = {};
	const lines = String(text || "").split("\n");
	for (let i = 0; i < lines.length; i += 1) {
		const m = lines[i].replace(/^[ \t]*[-*]?[ \t]*/, "").match(/^TICKET_VERDICT[ \t]+pi-inject#(\d+)[ \t]*[:：][ \t]*([A-Za-z]+)/i);
		if (m) out[m[1]] = String(m[2]).toUpperCase();
	}
	return out;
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
		},
	);
}

// ---- 任务书 ---------------------------------------------------------------------------
function workTask(t) {
	return [
		"【施工 · lane " + t.branch + "】" + project + "#" + t.n + " — " + t.brief,
		"cwd: " + t.dir + "（branch " + t.branch + "）  runTag: " + runTag,
		"1) 直读工单：`onedev_issue({action:\"get\", ref:\"" + project + "#" + t.n + "\"})` 与 `onedev_comment({action:\"list\", ref:\"" + project + "#" + t.n + "\"})`（末条是施工规格，票面 Done when = 唯一事实源）；先 `onedev_issue({action:\"claim\", ref:\"" + project + "#" + t.n + "\"})`。",
		"2) worktree 无依赖先 `npm install --no-audit --no-fund`；开工前 `git merge --no-edit " + integrateBranch + "`（冲突 ⇒ `git merge --abort` + 首行 `ABORT:` 停手）。",
		"3) 双轨 TDD：先写可编译守卫测试实测因目标行为缺失而红（编译错误不算 Red），再最小实现转绿；不得删/放宽断言、吞异常、静默 SKIP；守卫须精准红在点名该机制的断言行上；'Every/All' 按全域扫描，禁 break/前 N/行区间哨兵。",
		"4) 全量门禁唯一执行者：`" + gateCmd + "`（build→check→test→check:deep→version-matrix→context-semantics→host-pi-attest）全绿，贴退出码与汇总行。",
		"5) 生产路径可执行证据：真实入口命令 + 退出码 + 输出摘要，落 " + evRoot + "/t" + t.n + "/evidence/，同内容摘要写 " + evRoot + "/t" + t.n + "/context.md。",
		"6) 写集仅限本票修复面与其守卫测试；越界重构禁止。单文件 ≤300 行，单次落盘 ≤200 行。",
		'7) 完成即 `git add -A && git commit -m "' + project + "#" + t.n + ': <一句话>"`（一个 commit；禁 push、禁 merge 到 ' + integrateBranch + '）；`onedev_comment({action:"add", ref:"' + project + '#' + t.n + '", content:"<≤20 行事实骨架>"})`；不要关票。',
		"8) 正文首行裸写 `DONE:`（或 `ABORT:`）；并逐行给出 `GATE_CMD=` / `GATE_EXIT=` / `COMMIT=` / `GUARD_RED=`（红测试名 + 断言行）/ `EVIDENCE=`（命令 + 退出码）。",
	].join("\n");
}

function mergeTask() {
	const chain = MERGE_ORDER.map(function (n) {
		return "lane/pij5-" + n;
	}).join(" → ");
	return [
		"【串行合流 · " + project + " 两票 · 本刻唯一写者】cwd: " + repo + "（" + integrateBranch + "）  runTag: " + runTag,
		"前置：`git status --porcelain` 必须 0 行；记 PRE=$(git rev-parse HEAD)。",
		"1) 按序合流 " + chain + "，每条：`git merge --no-ff <branch> -m \"merge(<ref>): <一句话>\"`；冲突 ⇒ 只做「保留两侧修复语义」的最小消解（#60 白名单与 #61 diag 出口都在 src/diag.ts 邻域，两侧必须同时成立）；无解 ⇒ `git merge --abort` + 首行 `MERGE: CONFLICT` 停。",
		"2) 两条合完后在合并态跑 `" + gateCmd + "`；红 ⇒ `git reset --hard $PRE` + 首行 `MERGE: GATE_RED` + `ROLLBACK: $PRE` 停。",
		"3) 生产路径证据在合并态二次实算（severity=info 不再打 diag；diag/diagError 经 pi-log-hub），退出码贴出。",
		"4) 首行必须裸写 `MERGE: OK`（或 CONFLICT / GATE_RED）；并写 `HEAD=<sha>`、`ROLLBACK_POINT=$PRE`、`GATE_EXIT=<n>` 各一行。",
		"5) 不要关票、不要评论关单（关单由评审 PASS 后宿主执行）。禁：push、改判据、顺手重构、越界改文件。",
	].join("\n");
}

function reviewTask(round) {
	return [
		"【子地图意图偏离审查 · " + project + " 两票（#60/#61）· 第 " + round + " 轮】",
		"cwd: " + repo + "（" + integrateBranch + " 已合入两条 lane）  runTag: " + runTag,
		"读两张票正文+全部评论，以及 " + evRoot + "/t{60,61}/context.md 与 evidence/。查四类：",
		"① 凭证验伪：证据是否真跑（可复算的命令 + 退出码 + 输出），有无空跑假绿；守卫红是否真红在点名机制的断言行。",
		"② 偏离：合流后 `git log --stat PRE..HEAD` 与各 commit `git show --stat` ⊆ 各自写集；既有断言未被删弱；无吞异常/静默 SKIP。",
		"③ 意图对齐：票面 Done when 逐条对到生产调用链 file:line（#60 白名单与 Severity 类型同源；#61 src/** 无 console.warn/console.error 直写，diag/diagError 形状不变）。",
		"④ 耦合：#60 与 #61 在 src/diag.ts 邻域的改动是否互相保形；pi-log-hub 范式是否与 pi-cache-keeper/src/log-channel.ts 同构。",
		"禁重跑全量门禁（build→check→test→check:deep 等整条 gate 链）；只可定向单测、grep、node 探针。禁改任何文件，禁 OneDev 写操作。",
		"首行必须写 `VERDICT: PASS` 或 `VERDICT: FAIL`；随后逐票 `TICKET_VERDICT " + project + "#60|#61: PASS|FAIL`；FAIL 附缺陷清单（file:line + 复现命令）。",
	].join("\n");
}

function repairTask(round) {
	return [
		"【修复 lane · " + project + " 子地图审查未过 · 第 " + round + " 轮】",
		"cwd: " + repairDir + "（branch " + repairBranch + "）  runTag: " + runTag,
		"node_modules 缺失先 `npm install --no-audit --no-fund`；先 `git merge --no-edit " + integrateBranch + "`（冲突 ⇒ abort + `ABORT:` 停手）。",
		"读审查报告 " + evRoot + "/map-review-r" + round + ".md 的 blocker 清单逐条修；只修偏离/缺口，不加功能、不扩 scope、不动已 PASS 的票。",
		"修完 `" + gateCmd + "` 全绿并贴退出码；补/修守卫测试须真红→真绿；一个 commit；不 push、不 merge 到 " + integrateBranch + "。",
		"首行裸写 `DONE:`（或 `ABORT:`），并给 `GATE_EXIT=` / `COMMIT=`。",
	].join("\n");
}

function repairMergeTask(round) {
	return [
		"【串行合流 · 修复 lane 第 " + round + " 轮】cwd: " + repo + "（" + integrateBranch + "；本刻唯一写者）",
		"前置 `git status --porcelain` 0 行；记 PRE=$(git rev-parse HEAD)。",
		"1) `git merge --no-ff " + repairBranch + " -m \"fix(map r" + round + "): " + project + " 子地图意图偏离修复\"`；冲突 ⇒ abort + `MERGE: CONFLICT` 停。",
		"2) 合并态 `" + gateCmd + "`；红 ⇒ `git reset --hard $PRE` + `MERGE: GATE_RED` 停。",
		"3) 首行裸写 `MERGE: OK`，写 `HEAD=<sha>`、`GATE_EXIT=<n>`。不要关票。",
	].join("\n");
}

// ---- 流程 -----------------------------------------------------------------------------
function runLanes() {
	return runs.all(
		TICKETS.map(function (t) {
			return {
				key: "pij5-" + t.n + "-work",
				agent: "worker",
				cwd: t.dir,
				task: workTask(t),
				output: evRoot + "/t" + t.n + "/worker.md",
				label: "work " + project + "#" + t.n,
			};
		}),
	).then(function (results) {
		const lanes = [];
		for (let i = 0; i < TICKETS.length; i += 1) {
			const r = results[i] || {};
			const body = txt(r);
			lanes.push({
				n: TICKETS[i].n,
				ok: r.ok === true && !hasAbort(body),
				runId: r.runId || "",
				outputReference: r.outputReference || "",
			});
		}
		return lanes;
	});
}

function mergeAll() {
	return safeRun("pij5-merge", {
		agent: "delegate",
		cwd: repo,
		task: mergeTask(),
		output: evRoot + "/merge.md",
		label: "merge " + project + " 2 lanes",
	}).then(function (m) {
		const st = mergeStatusOf(txt(m));
		return { ok: m && m.ok === true && st === "OK", reason: st || "unparsed", runId: (m && m.runId) || "", outputReference: (m && m.outputReference) || "" };
	});
}

function mapLoop(round) {
	return safeRun("pij5-map-review-r" + round, {
		agent: "reviewer",
		cwd: repo,
		task: reviewTask(round),
		output: evRoot + "/map-review-r" + round + ".md",
		label: "map-review r" + round,
	}).then(function (r) {
		const body = txt(r);
		const v = verdictOf(body);
		const per = ticketVerdicts(body);
		if (!r || r.ok !== true) return { ok: false, status: "MAP_REVIEW_FAILED", round: round, per: per };
		if (v === "PASS") return { ok: true, status: "DONE", verdict: "PASS", round: round, per: per, runId: r.runId || "", outputReference: r.outputReference || "" };
		if (round >= MAX_ROUNDS) return { ok: false, status: "MAP_REVIEW_FAIL", verdict: v, round: round, per: per };
		return safeRun("pij5-repair-r" + round, {
			agent: "worker",
			cwd: repairDir,
			task: repairTask(round),
			output: evRoot + "/repair-r" + round + ".md",
			label: "repair r" + round,
		}).then(function (w) {
			if (!w || w.ok !== true || hasAbort(txt(w))) return { ok: false, status: "REPAIR_FAILED", round: round, per: per };
			return safeRun("pij5-repair-merge-r" + round, {
				agent: "delegate",
				cwd: repo,
				task: repairMergeTask(round),
				output: evRoot + "/repair-merge-r" + round + ".md",
				label: "repair-merge r" + round,
			}).then(function (m) {
				if (!m || m.ok !== true || mergeStatusOf(txt(m)) !== "OK") return { ok: false, status: "REPAIR_MERGE_FAILED", round: round, per: per };
				return mapLoop(round + 1);
			});
		});
	});
}

const trail = [];
const lanes = await runLanes();
trail.push({ step: "lanes", ok: lanes.every(function (l) { return l.ok === true; }), lanes: lanes });
if (!lanes.every(function (l) { return l.ok === true; })) {
	return { ok: false, status: "HALTED", stage: "lanes", runTag: runTag, lanes: lanes, trail: trail };
}

const merge = await mergeAll();
trail.push({ step: "merge", ok: merge.ok === true, reason: merge.reason });
if (!merge.ok) return { ok: false, status: "HALTED", stage: "merge", runTag: runTag, merge: merge, lanes: lanes, trail: trail };

const review = await mapLoop(1);
trail.push({ step: "map-review", ok: review.ok === true, round: review.round || 0, status: review.status });

return {
	ok: review.ok === true,
	status: review.ok === true ? "DONE" : "HALTED",
	runTag: runTag,
	lanes: lanes,
	merge: merge,
	mapReview: review,
	trail: trail,
};
