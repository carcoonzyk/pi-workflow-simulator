/**
 * stage3 · pi-bookmark 探针节流载体（#40 窗口不塌+信号去重 / #41 回填指引+pending 挂起与冷却）
 * 形状：两条 worker lane 并行（#40、#41）→ 串行合流（仓库根唯一写者，**授权语义消解**：两侧语义都保留）
 *       → fresh reviewer 子地图意图偏离审查（#40/#41，并核与已关 #33-#39 的一致性）⇄ 有界修复 lane。
 * 纪律：lane 成功 = 首行 `DONE:` + 正文 `GATE_EXIT=0` + 无 `ABORT:`；合流前置 = 跟踪面 0 改动 + 未跟踪清单 U0 前后一致（#39 口径）。
 * 只用 runs.all / runs.run / Promise 链 / top-level await；禁 model / timeoutMs / runs.lanes；禁嵌套 async。
 * args: { runTag, session: { project, repoCwd, laneRoot, evidenceRoot, integrateBranch, gateCmd } }
 */

const s = (args && args.session) || {};
const runTag = args && args.runTag ? String(args.runTag) : "pb8";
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
const TICKETS = ["40", "41"];
const LANE40 = laneRoot + "/pb8-40";
const LANE41 = laneRoot + "/pb8-41";
const repairDir = laneRoot + "/pb8-repair";
const repairBranch = "lane/pb8-repair";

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
		"3) 双轨 TDD：先写可编译守卫测试实测因目标行为缺失而红（编译错误不算 Red），再最小实现转绿；不得删/放宽断言、吞异常、静默 SKIP；'Every/All' 全域扫描，禁 break/前 N/行区间哨兵。",
		"4) 分区纪律（避免与并行 lane 撞同一片）：本票只改票面点名的文件与其守卫测试；#40 = gauge.ts/soft.ts/attention.ts 的 record·eatWindow·context_volume 面；#41 = blocks.ts/attention-rules.ts/attention.ts 的 pending·cooldown·acceptProbe 面 + store 落库面。撞面处只加本票所需的最小钩子，不重构对侧。",
		"5) 全量门禁唯一执行者：`" + gateCmd + "`（build→check→test→check:deep）全绿，贴退出码与汇总行。",
		"6) 生产路径可执行证据：真实入口命令 + 退出码 + 输出摘要，落 " + evRoot + "/t" + ticket + "/evidence/，摘要写 " + evRoot + "/t" + ticket + "/context.md。",
		"7) 完成即 `git add -A && git commit -m \"" + project + "#" + ticket + ": <一句话>" + "\"`（一个 commit；禁 push、禁 merge 到 " + integrateBranch + "）；`onedev_comment({action:\"add\", ref:\"" + project + "#" + ticket + "\", content:\"<≤20 行事实骨架>\"})`；不要关票。",
		"8) **完工声明（硬性）**：首行裸写 `DONE:`（未完成或门禁未跑 ⇒ 改首行 `ABORT: <原因>` 并停手）；正文逐行给 `GATE_EXIT=<n>`（必须 0）、`COMMIT=<sha>`、`GUARD_RED=<红测试名 + 断言行>`、`EVIDENCE=<命令 + 退出码>`。",
	].join("\n");
}

function mergeTask() {
	return [
		"【串行合流 · #40+#41 · 本刻唯一写者】cwd: " + repo + "（" + integrateBranch + "）  runTag: " + runTag,
		"记录 PRE=$(git rev-parse HEAD)。",
		"前置（pi-bookmark#39 口径）a) `git status --porcelain --untracked-files=no` 必须 0 行；b) 起手 `git ls-files --others --exclude-standard | sort > /tmp/u0.txt` 记录既有未跟踪清单 U0，结束时逐行一致（禁新增/删除/移动/git add）；c) 冲突处理见下。",
		"1) 按序 `git merge --no-ff lane/pb8-40 -m \"merge(pi-bookmark#40): 休息窗口不被心跳吃穿 + 信号变化检测\"`、`git merge --no-ff lane/pb8-41 -m \"merge(pi-bookmark#41): 复述探针回填指引 + pending 落库与冷却\"`。",
		"2) **授权语义消解**：撞面冲突时按「#40 窗口/信号层、#41 探针/等待层」两侧语义都保留做最小消解（例：attention.ts 里 record/eatWindow 取 #40、pending/cooldown 取 #41；不得取舍任一侧、不得删任一断言）；仍无解才 `git merge --abort` + 首行 `MERGE: CONFLICT` 停。",
		"3) 合并态跑 `" + gateCmd + "`；红 ⇒ `git reset --hard $PRE` + 首行 `MERGE: GATE_RED` + `ROLLBACK: $PRE` 停。",
		"4) 生产路径二次实算：重放首场会话信号序列 fixture（69 soft context_volume + 25 hard + 2 info）→ probe 注入 ≤2、probe_unfilled 1、context_volume 仅变化点；贴命令与退出码。",
		"5) 首行必须裸写 `MERGE: OK`（或 CONFLICT / GATE_RED）；并写 `HEAD=<sha>`、`ROLLBACK_POINT=$PRE`、`GATE_EXIT=<n>`（必须 0）、`UNTRACKED_UNCHANGED=yes|no` 各一行。",
		"6) 不要关票、不要评论关单。禁：push、改判据、顺手重构、越界改文件、删除或 git add 既有未跟踪文件。",
	].join("\n");
}

function reviewTask(round) {
	return [
		"【子地图意图偏离审查 · " + project + " 两票（#" + "40/#" + "41）· 第 " + round + " 轮】",
		"cwd: " + repo + "（" + integrateBranch + " 已合入两条 lane）  runTag: " + runTag,
		"读两票正文+全部评论：`" + project + "#40`（休息窗口不被心跳吃穿 + 信号变化检测）、`" + project + "#41`（复述探针回填指引 + pending 落库与冷却），以及 " + evRoot + "/t40、t41 的 evidence 与 context.md。查四类：",
		"① 凭证验伪：证据是否真跑（可复算命令 + 退出码 + 计数）；守卫红是真红在点名机制的断言行；空跑假绿即 FAIL。",
		"② 偏离：`git log --stat PRE..HEAD` 与各 commit `git show --stat` ⊆ 两票写集；消解是否取舍了任一侧语义；无删弱断言、无吞异常/静默 SKIP；既有未跟踪文件未被 git add 或删除。",
		"③ 意图对齐：Done when 逐条对到生产调用链 file:line（#40：量测不吃窗口 + W_FLOOR 下界 + context_volume 变化检测，20 轮稳态窗口不变、p=0.024 不 due；#41：块 = 标题 + 问句 + 回填行（含 bookmark_recall 与 目标/下一步 且与 tool schema 同源）、dedupeKey 随内容变、pending 落库、pending 期 10 轮 0 注入 0 新增 probe_unfilled、cooldown 到点可再问、回填后 applyProbe 正常）。",
		"④ 一致性：#40/#41 与已关票 #36（段键/换代）、#37（日志分级与事件名）、#38（footer 徽标/status 命令）、#39（合流前置）不冲突；探针块文本仍走 blocks.ts 唯一事实源；README/docs/skill 若有命令或块文本口径则同步。",
		"禁重跑全量门禁（build→check→test→check:deep 整链）；只可定向单测、grep、node 探针。禁改任何文件，禁 OneDev 写操作。",
		"首行必须写 `VERDICT: PASS` 或 `VERDICT: FAIL`；随后必须给齐两行 `TICKET_VERDICT " + project + "#40: PASS|FAIL` 与 `TICKET_VERDICT " + project + "#41: PASS|FAIL`；FAIL 附缺陷清单（file:line + 复现命令）。",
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
function runLanes() {
	return runs.all([
		{
			key: "pb8-40-work",
			agent: "worker",
			cwd: LANE40,
			task: workTask("40", LANE40, "lane/pb8-40", "休息窗口不被每轮心跳吃穿（量测不吃窗口 + W_FLOOR 下界）+ context_volume 变化检测"),
			output: evRoot + "/t40/worker.md",
			label: "work pi-bookmark#40",
		},
		{
			key: "pb8-41-work",
			agent: "worker",
			cwd: LANE41,
			task: workTask("41", LANE41, "lane/pb8-41", "复述探针块加书面语回填行（bookmark_recall + 目标/下一步）+ pending 落库 + 空回填挂起与冷却 + dedupeKey 随内容"),
			output: evRoot + "/t41/worker.md",
			label: "work pi-bookmark#41",
		},
	]).then(function (results) {
		const map = [
			{ n: "40", r: results[0] },
			{ n: "41", r: results[1] },
		];
		const lanes = [];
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

function mergeAll() {
	return safeRun("pb8-merge", {
		agent: "delegate",
		cwd: repo,
		task: mergeTask(),
		output: evRoot + "/pb8-merge.md",
		label: "merge #40+#41",
	}).then(function (m) {
		const b = txt(m);
		const st = mergeStatusOf(b);
		return {
			ok: m && m.ok === true && st === "OK" && /GATE_EXIT[ \t]*=[ \t]*0\b/.test(b) && /UNTRACKED_UNCHANGED[ \t]*=[ \t]*yes\b/.test(b),
			reason: st || "unparsed",
			runId: (m && m.runId) || "",
			outputReference: (m && m.outputReference) || "",
		};
	});
}

function mapLoop(round) {
	return safeRun("pb8-map-review-r" + round, {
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
		return safeRun("pb8-repair-r" + round, {
			agent: "worker",
			cwd: repairDir,
			task: repairTask(round),
			output: evRoot + "/repair-r" + round + ".md",
			label: "repair r" + round,
		}).then(function (w) {
			const wb = txt(w);
			if (!w || w.ok !== true || hasAbort(wb) || !declaredDone(wb)) return { ok: false, status: "REPAIR_FAILED", round: round, per: per };
			return safeRun("pb8-merge-r" + round, {
				agent: "delegate",
				cwd: repo,
				task: [
					"【串行合流 · 修复 lane 第 " + round + " 轮 · 唯一写者】cwd: " + repo + "（" + integrateBranch + "）",
					"记录 PRE=$(git rev-parse HEAD)；跟踪面 `git status --porcelain --untracked-files=no` 必须 0 行；起手/收尾未跟踪清单 U0 必须逐行一致。",
					"1) `git merge --no-ff " + repairBranch + " -m \"fix(map r" + round + "): " + project + " 探针节流偏离修复\"`；冲突 ⇒ abort + `MERGE: CONFLICT` 停。",
					"2) 合并态 `" + gateCmd + "`；红 ⇒ `git reset --hard $PRE` + `MERGE: GATE_RED` 停。",
					"3) 首行裸写 `MERGE: OK`，写 `HEAD=<sha>`、`GATE_EXIT=<n>`（必须 0）、`UNTRACKED_UNCHANGED=yes|no`。不要关票。",
				].join("\n"),
				output: evRoot + "/pb8-merge-r" + round + ".md",
				label: "repair-merge r" + round,
			}).then(function (m2) {
				const b2 = txt(m2);
				if (!m2 || m2.ok !== true || mergeStatusOf(b2) !== "OK" || !/GATE_EXIT[ \t]*=[ \t]*0\b/.test(b2)) {
					return { ok: false, status: "REPAIR_MERGE_FAILED", round: round, per: per };
				}
				return mapLoop(round + 1);
			});
		});
	});
}

const trail = [];
const lanes = await runLanes();
trail.push({ step: "lanes:40,41", ok: lanes.every(function (l) { return l.ok === true; }) });
if (!lanes.every(function (l) { return l.ok === true; })) {
	return { ok: false, status: "HALTED", stage: "lanes", runTag: runTag, lanes: lanes, trail: trail };
}

const merge = await mergeAll();
trail.push({ step: "merge", ok: merge.ok === true, reason: merge.reason });
if (!merge.ok) return { ok: false, status: "HALTED", stage: "merge", runTag: runTag, merge: merge, lanes: lanes, trail: trail };

const review = await mapLoop(1);
trail.push({ step: "map-review", ok: review.ok === true, round: review.round || 0, status: review.status || "" });

return {
	ok: review.ok === true,
	status: review.ok === true ? "DONE" : "HALTED",
	runTag: runTag,
	lanes: lanes,
	merge: merge,
	mapReview: review,
	trail: trail,
};
