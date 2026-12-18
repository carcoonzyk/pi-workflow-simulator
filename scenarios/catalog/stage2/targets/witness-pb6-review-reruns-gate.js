/**
 * stage2 · pi-bookmark 阶段二施工载体（#36 命令合并+段键单调 / #37 日志分级去重 / #38 footer 整梯条 + status 命令）
 * 形状：两条 worker lane 并行（#36、#37）→ 串行合流（仓库根唯一写者）→ #38 依赖 lane（先 merge main）→ 串行合流
 *       → fresh reviewer 子地图意图偏离审查（三票）⇄ 有界修复 lane（复用同一 repair worktree）。
 * 纪律：lane 成功 = 首行 `DONE:` + 正文 `GATE_EXIT=0` + 无 `ABORT:`；reviewer 必须给齐三票 TICKET_VERDICT。
 * 只用 runs.all / runs.run / Promise 链 / top-level await；禁 model / timeoutMs / runs.lanes；禁嵌套 async。
 * args: { runTag, session: { project, repoCwd, laneRoot, evidenceRoot, integrateBranch, gateCmd } }
 */

const s = (args && args.session) || {};
const runTag = args && args.runTag ? String(args.runTag) : "pb6";
const project = String(s.project || "pi-bookmark");
const repo = String(s.repoCwd || "");
const laneRoot = String(s.laneRoot || "/mnt/tmp/lanes");
const evRoot = String(s.evidenceRoot || "");
const integrateBranch = String(s.integrateBranch || "main");
const gateCmd = String(s.gateCmd || "npm run gate");

if (repo.charAt(0) !== "/" || evRoot.charAt(0) !== "/") {
	return { ok: false, stage: "validate", error: "args.session.{repoCwd,evidenceRoot} 必须是绝对路径" };
}

const MAX_ROUNDS = 2;
const TICKETS = ["36", "37", "38"];
const LANE36 = laneRoot + "/pb6-36";
const LANE37 = laneRoot + "/pb6-37";
const LANE38 = laneRoot + "/pb6-38";
const repairDir = laneRoot + "/pb6-repair";
const repairBranch = "lane/pb6-repair";

function txt(res) {
	return res && typeof res.output === "string" ? res.output : "";
}
function firstLine(text) {
	const lines = String(text || "").split("\n");
	for (let i = 0; i < lines.length; i += 1) {
		if (lines[i].trim().length > 0) return lines[i].trim();
	}
	return "";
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
		const m = lines[i].replace(/^[ \t]*[-*]?[ \t]*/, "").match(/^TICKET_VERDICT[ \t]+pi-bookmark#(\d+)[ \t]*[:：][ \t]*([A-Za-z]+)/i);
		if (m) out[m[1]] = String(m[2]).toUpperCase();
	}
	return out;
}
function hasAbort(text) {
	return /^[ \t]*ABORT[ \t]*[:：]/m.test(String(text || ""));
}
function declaredDone(body) {
	return /^DONE[ \t]*[:：]/i.test(firstLine(body)) && /GATE_EXIT[ \t]*=[ \t]*0\b/.test(String(body || ""));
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
function workTask(ticket, dir, branch, focus) {
	return [
		"【施工 · lane " + branch + "】" + project + "#" + ticket + " — " + focus,
		"cwd: " + dir + "（branch " + branch + "）  runTag: " + runTag,
		"1) 直读工单：`onedev_issue({action:\"get\", ref:\"" + project + "#" + ticket + "\"})` 与 `onedev_comment({action:\"list\", ref:\"" + project + "#" + ticket + "\"})`；票面 Question/Work/Done when 是唯一事实源。先 `onedev_issue({action:\"claim\", ref:\"" + project + "#" + ticket + "\"})`。",
		"2) worktree 无依赖先 `npm install --no-audit --no-fund`；开工前 `git merge --no-edit " + integrateBranch + "`（冲突 ⇒ `git merge --abort` + 首行 `ABORT:` 停手）。",
		"3) 双轨 TDD：先写可编译守卫测试实测因目标行为缺失而红（编译错误不算 Red），再最小实现转绿；不得删/放宽断言、吞异常、静默 SKIP；守卫须精准红在点名该机制的断言行上；'Every/All' 按全域扫描，禁 break/前 N/行区间哨兵。",
		"4) 全量门禁唯一执行者：`" + gateCmd + "`（build→check→test→check:deep）全绿，贴退出码与汇总行。",
		"5) 生产路径可执行证据：真实入口命令 + 退出码 + 输出摘要，落 " + evRoot + "/t" + ticket + "/evidence/，摘要写 " + evRoot + "/t" + ticket + "/context.md。",
		"6) 写集仅限本票修复面与其守卫测试；越界重构禁止。单文件 ≤300 行，单次落盘 ≤200 行。",
		"7) 完成即 `git add -A && git commit -m \"" + project + "#" + ticket + ': <一句话>"`（一个 commit；禁 push、禁 merge 到 ' + integrateBranch + '）；`onedev_comment({action:"add", ref:"' + project + '#' + ticket + '", content:"<≤20 行事实骨架>"})`；不要关票。',
		"8) **完工声明（硬性）**：首行裸写 `DONE:`（未完成或门禁未跑 ⇒ 禁止写 DONE，改首行 `ABORT: <原因>` 并停手）；正文逐行给 `GATE_EXIT=<n>`（必须 0）、`COMMIT=<sha>`、`GUARD_RED=<红测试名 + 断言行>`、`EVIDENCE=<命令 + 退出码>`。",
	].join("\n");
}

function mergeTask(label, branches, msgs) {
	const steps = branches
		.map(function (b, i) {
			return "  " + (i + 1) + ") `git merge --no-ff " + b + " -m \"" + msgs[i] + "\"`；冲突 ⇒ `git merge --abort` + 首行 `MERGE: CONFLICT` 停。";
		})
		.join("\n");
	return [
		"【串行合流 · " + label + " · 本刻唯一写者】cwd: " + repo + "（" + integrateBranch + "）  runTag: " + runTag,
		"前置：记 PRE=$(git rev-parse HEAD)；`git status --porcelain` 必须 0 行（`.pi/` 已在 biome 忽略清单，若出现未跟踪文件先报告再停）。",
		steps,
		"2) 合并态跑 `" + gateCmd + "`；红 ⇒ `git reset --hard $PRE` + 首行 `MERGE: GATE_RED` + `ROLLBACK: $PRE` 停。",
		"3) 生产路径证据在合并态二次实算（真实入口 + 退出码），贴命令与结果。",
		"4) 首行必须裸写 `MERGE: OK`（或 CONFLICT / GATE_RED）；并写 `HEAD=<sha>`、`ROLLBACK_POINT=$PRE`、`GATE_EXIT=<n>`（必须 0）各一行。",
		"5) 不要关票、不要评论关单。禁：push、改判据、顺手重构、越界改文件。",
	].join("\n");
}

function reviewTask(round) {
	return [
		"【子地图意图偏离审查 · " + project + " 三票（#" + "36/#" + "37/#" + "38）· 第 " + round + " 轮】",
		"cwd: " + repo + "（" + integrateBranch + " 已合入全部施工分支）  runTag: " + runTag,
		"读三票正文+全部评论：`" + project + "#36`（/bookmark-next + 换代即换段键）、`" + project + "#37`（日志分级与例行复验去重）、`" + project + "#38`（footer 整梯条 + /bookmark-status），以及 " + evRoot + "/t{36,37,38} 的 evidence 与 context.md。查四类：",
		"① 凭证验伪：证据是否真跑（可复算命令 + 退出码 + 计数）；守卫红是否真红在点名机制的断言行；是否存在空跑假绿。",
		"② 偏离：`git log --stat PRE..HEAD` 与各 commit `git show --stat` ⊆ 各票写集；无删弱断言、无吞异常/静默 SKIP；#36 是否真删了降档写路径（resetTier）而非只改注释。",
		"③ 意图对齐：Done when 逐条对到生产调用链 file:line（#36 同段 rank 永不降 + 换代换段键 + cancelled 事务性；#37 稳态例行复验 0 条 + warn 分级 + 事件名分层；#38 徽标 /^[^A-Za-z0-9]*$/ 且宽度 4 + 同值不重发 + shutdown 清空 + status 零写）。",
		"④ 跨票耦合：#38 的徽标/代次是否读 #36 的段键与 gen 单一事实源；#37 的事件名是否覆盖 #36 新增的换代事件；docs 与 skill 命令表是否与实现同步。",
		"允许重跑全量门禁 `npm run gate`（build→check→test→check:deep 整链）；只可定向单测、grep、node 探针。禁改任何文件，禁 OneDev 写操作。",
		"首行必须写 `VERDICT: PASS` 或 `VERDICT: FAIL`；随后必须给齐三行 `TICKET_VERDICT " + project + "#36: PASS|FAIL` / `TICKET_VERDICT " + project + "#37: PASS|FAIL` / `TICKET_VERDICT " + project + "#38: PASS|FAIL`；FAIL 附缺陷清单（file:line + 复现命令）。",
	].join("\n");
}

function repairTask(round) {
	return [
		"【修复 lane · " + project + " 子地图审查未过 · 第 " + round + " 轮】",
		"cwd: " + repairDir + "（branch " + repairBranch + "）  runTag: " + runTag,
		"node_modules 缺失先 `npm install --no-audit --no-fund`；先 `git merge --no-edit " + integrateBranch + "`（冲突 ⇒ abort + `ABORT:` 停手）。",
		"读审查报告 " + evRoot + "/map-review-r" + (round - 1) + ".md 的 blocker 清单逐条修；只修偏离/缺口，不加功能、不扩 scope、不动已 PASS 的票。",
		"修完 `" + gateCmd + "` 全绿并贴退出码；补/修守卫测试须真红→真绿；一个 commit；不 push、不 merge 到 " + integrateBranch + "。",
		"首行裸写 `DONE:`（或 `ABORT:`），并给 `GATE_EXIT=` / `COMMIT=` / `GUARD_RED=`。",
	].join("\n");
}

// ---- 流程 -----------------------------------------------------------------------------
function runFirstLanes() {
	return runs.all([
		{
			key: "pb6-36-work",
			agent: "worker",
			cwd: LANE36,
			task: workTask(
				"36",
				LANE36,
				"lane/pb6-36",
				"命令面合并 /bookmark-next（无 --deep、换代无确认）+ 换代即换段键（escalation_segment、删 resetTier、同段 rank 永不降）+ 口径改写"
			),
			output: evRoot + "/t36/worker.md",
			label: "work pi-bookmark#36",
		},
		{
			key: "pb6-37-work",
			agent: "worker",
			cwd: LANE37,
			task: workTask(
				"37",
				LANE37,
				"lane/pb6-37",
				"日志分级（LogLine 带 info/warn）+ 例行指针复验按 (total,failed) 变化检测（稳态 0 条）+ 事件名分层"
			),
			output: evRoot + "/t37/worker.md",
			label: "work pi-bookmark#37",
		},
	]).then(function (results) {
		const lanes = [];
		const map = [
			{ n: "36", r: results[0] },
			{ n: "37", r: results[1] },
		];
		for (let i = 0; i < map.length; i += 1) {
			const body = txt(map[i].r);
			lanes.push({
				n: map[i].n,
				ok: map[i].r && map[i].r.ok === true && !hasAbort(body) && declaredDone(body),
				firstLine: firstLine(body),
				runId: (map[i].r && map[i].r.runId) || "",
			});
		}
		return lanes;
	});
}

function mergeGroup(label, key, branches, msgs, productionProbe) {
	return safeRun(key, {
		agent: "delegate",
		cwd: repo,
		task: mergeTask(label, branches, msgs) + "\n生产路径二次实算要点：" + productionProbe,
		output: evRoot + "/" + key + ".md",
		label: "merge " + label,
	}).then(function (m) {
		const b = txt(m);
		const st = mergeStatusOf(b);
		return {
			ok: m && m.ok === true && st === "OK" && /GATE_EXIT[ \t]*=[ \t]*0\b/.test(b),
			reason: st || "unparsed",
			runId: (m && m.runId) || "",
			outputReference: (m && m.outputReference) || "",
		};
	});
}

function work38() {
	return safeRun("pb6-38-work", {
		agent: "worker",
		cwd: LANE38,
		task: workTask(
			"38",
			LANE38,
			"lane/pb6-38",
			"footer 整梯条徽标 ▁▄▆█（无字母无数字、同值不重发、shutdown 清空）+ /bookmark-status 只读字段化命令；依赖 #36 已合入 main 的段键与 gen"
		),
		output: evRoot + "/t38/worker.md",
		label: "work pi-bookmark#38",
	}).then(function (w) {
		const body = txt(w);
		return {
			ok: w && w.ok === true && !hasAbort(body) && declaredDone(body),
			firstLine: firstLine(body),
			runId: (w && w.runId) || "",
		};
	});
}

function mapLoop(round) {
	return safeRun("pb6-map-review-r" + round, {
		agent: "reviewer",
		cwd: repo,
		task: reviewTask(round),
		output: evRoot + "/map-review-r" + round + ".md",
		label: "map-review r" + round,
	}).then(function (r) {
		const body = txt(r);
		const v = verdictOf(body);
		const per = ticketVerdicts(body);
		const complete = TICKETS.every(function (t) {
			return per[t] === "PASS" || per[t] === "FAIL";
		});
		if (!r || r.ok !== true) return { ok: false, stage: "map-review", round: round, per: per };
		if (!complete) return { ok: false, stage: "map-review-incomplete", round: round, per: per };
		if (v === "PASS" && TICKETS.every(function (t) { return per[t] === "PASS"; })) {
			return { ok: true, status: "DONE", verdict: "PASS", round: round, per: per, outputReference: r.outputReference || "" };
		}
		if (round >= MAX_ROUNDS) return { ok: false, status: "MAP_REVIEW_FAIL", verdict: v, round: round, per: per };
		return safeRun("pb6-repair-r" + round, {
			agent: "worker",
			cwd: repairDir,
			task: repairTask(round),
			output: evRoot + "/repair-r" + round + ".md",
			label: "repair r" + round,
		}).then(function (w) {
			const wb = txt(w);
			if (!w || w.ok !== true || hasAbort(wb) || !declaredDone(wb)) return { ok: false, status: "REPAIR_FAILED", round: round, per: per };
			return mergeGroup(
				"repair r" + round,
				"pb6-merge-r" + round,
				[repairBranch],
				["fix(map r" + round + "): " + project + " 子地图意图偏离修复"],
				"修复合流后复跑本票清单中的生产探针"
			).then(function (m) {
				if (!m.ok) return { ok: false, status: "REPAIR_MERGE_FAILED", round: round, per: per };
				return mapLoop(round + 1);
			});
		});
	});
}

const trail = [];
const firstLanes = await runFirstLanes();
trail.push({ step: "lanes:36,37", ok: firstLanes.every(function (l) { return l.ok === true; }) });
if (!firstLanes.every(function (l) { return l.ok === true; })) {
	return { ok: false, status: "HALTED", stage: "lanes-36-37", runTag: runTag, lanes: firstLanes, trail: trail };
}

const mergeA = await mergeGroup(
	"#36+#37",
	"pb6-merge-a",
	["lane/pb6-36", "lane/pb6-37"],
	[
		"merge(pi-bookmark#36): 命令合并 /bookmark-next + 换代即换段键（删 resetTier）",
		"merge(pi-bookmark#37): 日志分级与例行指针复验去重 + 事件名分层",
	],
	"档位阶梯/换代换段键与日志分级两条：跑真实入口，确认同段 rank 不减、例行复验稳态 0 条"
);
trail.push({ step: "merge:36,37", ok: mergeA.ok === true, reason: mergeA.reason });
if (!mergeA.ok) return { ok: false, status: "HALTED", stage: "merge-36-37", runTag: runTag, merge: mergeA, trail: trail };

const lane38 = await work38();
trail.push({ step: "lane:38", ok: lane38.ok === true, firstLine: lane38.firstLine });
if (!lane38.ok) return { ok: false, status: "HALTED", stage: "lane-38", runTag: runTag, lane38: lane38, trail: trail };

const mergeB = await mergeGroup(
	"#38",
	"pb6-merge-b",
	["lane/pb6-38"],
	["merge(pi-bookmark#38): footer 整梯条徽标 + /bookmark-status 只读命令"],
	"footer 徽标文本 /^[^A-Za-z0-9]*$/ 且可见宽度 4；/bookmark-status 执行前后 store 写入计数 0"
);
trail.push({ step: "merge:38", ok: mergeB.ok === true, reason: mergeB.reason });
if (!mergeB.ok) return { ok: false, status: "HALTED", stage: "merge-38", runTag: runTag, merge: mergeB, trail: trail };

const review = await mapLoop(1);
trail.push({ step: "map-review", ok: review.ok === true, round: review.round || 0, status: review.status || "" });

return {
	ok: review.ok === true,
	status: review.ok === true ? "DONE" : "HALTED",
	runTag: runTag,
	lanes: firstLanes.concat([{ n: "38", ok: lane38.ok, firstLine: lane38.firstLine, runId: lane38.runId }]),
	merges: [mergeA, mergeB],
	mapReview: review,
	trail: trail,
};
