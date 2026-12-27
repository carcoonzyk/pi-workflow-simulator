/**
 * pi-bookmark 施工载体（地图 pi-bookmark#1 · 施工票 #18–#30）。
 *
 * 纪律（与 planning mirror 对齐）：
 *  - worker：直读工单 + 施工 + 全量门禁 + 生产路径可执行证据；
 *  - reviewer：只做凭证验伪 / 偏离 / 意图对齐，不重跑全量门禁；
 *  - 合流 delegate：串行单写者（merge --no-ff + 全量门禁 + OneDev close）；
 *  - 串行合流：所有 merge 经同一 mergeTail 队列，一次只合一条分支；
 *  - 子地图（band）全部票完成后 fresh reviewer 做整带意图偏离审查，FAIL → 修复 lane；
 *  - 整图（#30 之后）fresh reviewer 做全图意图偏离审查，FAIL → 修复 lane。
 *
 * 形状约束：只用 runs.run / Promise 链 / top-level await；禁 model / timeoutMs；
 * 禁嵌套 async；禁 runs.lanes / runs.host / runs.status / runs.steer。
 *
 * args: { runTag, session: { repoCwd, laneRoot, evidenceRoot, integrateBranch, gateCmd } }
 */

const s = (args && args.session) || {};
const runTag = args && args.runTag ? String(args.runTag) : "pb";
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

const MAX_TICKET_ROUNDS = 2;
const MAX_BAND_ROUNDS = 2;
const MAX_MAP_ROUNDS = 2;

const TICKETS = [
	{ n: 18, band: "core", deps: [], title: "core-1 存储层：SQLite 单库 + 四表 + session_id 分区", writes: "src/core/**、test/**" },
	{ n: 19, band: "core", deps: [18], title: "core-2 schema 解析 + 机械校验 + bookmark_write 回执", writes: "src/core/**、test/**" },
	{ n: 20, band: "core", deps: [19], title: "core-3 收敛三件套：同键覆盖 + 代际降级 + 事件点重写 + history", writes: "src/core/**、test/**" },
	{ n: 21, band: "signals", deps: [18], title: "signals-1 水位 + 休息窗口 + signals 表 + 状态机", writes: "src/signals/**、test/**" },
	{ n: 22, band: "signals", deps: [21], title: "signals-2 复述探针 + bookmark_recall + 决策模型（noul + choice）", writes: "src/signals/**、test/**" },
	{ n: 23, band: "signals", deps: [21], title: "signals-3 硬事实 3 条 + 软信号 4 条", writes: "src/signals/**、test/**" },
	{ n: 24, band: "ops", deps: [18], title: "ops-1 压缩（浅 / 深）+ /bookmark-compress", writes: "src/ops/**、test/**" },
	{ n: 25, band: "ops", deps: [24, 20], title: "ops-2 换代 + 到期清单 + 升级档位（单调）", writes: "src/ops/**、test/**" },
	{ n: 26, band: "ops", deps: [25], title: "ops-3 handoff + 会话钩子（before_compact / tree / shutdown）", writes: "src/ops/**、test/**" },
	{ n: 27, band: "surface", deps: [19], title: "surface-1 manifest + 6 工具 + 2 命令 + 6 钩子接线", writes: "src/surface/**、src/index.ts、test/**" },
	{ n: 28, band: "surface", deps: [19, 21], title: "surface-2 注入面：pi-inject 接缝 + 6 块格式 + 触发算法", writes: "src/surface/**、test/**" },
	{ n: 29, band: "surface", deps: [18], title: "surface-3 fork / clone / new / resume 的 session_id 入口", writes: "src/surface/**、test/**" },
	{ n: 30, band: "acceptance", deps: [26, 27, 28, 29], title: "验收：冷启动接管测试（机械校验 + S 检验 M）+ 文档落盘", writes: "docs/**、skills/bookmark/**、test/**" },
];

const BANDS = [
	{ key: "core", tickets: [18, 19, 20], review: true },
	{ key: "signals", tickets: [21, 22, 23], review: true },
	{ key: "ops", tickets: [24, 25, 26], review: true },
	{ key: "surface", tickets: [29, 27, 28], review: true },
	{ key: "acceptance", tickets: [30], review: false },
];

const ticketByN = {};
TICKETS.forEach(function (t) {
	ticketByN[t.n] = t;
});

function refOf(t) {
	return "pi-bookmark#" + t.n;
}
function laneDir(bandKey) {
	return laneRoot + "/pb-" + bandKey;
}
function laneBranch(bandKey) {
	return "feat/pb-" + bandKey;
}
function repairDir() {
	return laneRoot + "/pb-repair";
}
function repairBranch() {
	return "feat/pb-repair";
}
function evPath(t, name) {
	return evRoot + "/" + t.band + "/" + t.n + "/" + name;
}
function outPath(rel) {
	return evRoot + "/" + rel;
}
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

function workerRules(t) {
	return [
		"【硬纪律】",
		'1) 直读工单：' + refOf(t) + ' —— `onedev_issue({action:"get", ref:"' + refOf(t) + '", include:"description"})`；先 `onedev_issue({action:"claim", ref:"' + refOf(t) + '"})` 认领；依据评论 `onedev_comment({action:"list", ref:"' + refOf(t) + '"})`。票面 Done when = 唯一事实源，不得自创口径或弱化断言。',
		"2) 你的 cwd 是该 lane 独立 worktree（本刻唯一写者）。node_modules 缺失先 `npm install --no-audit --no-fund`；开工前并入集成分支：`git merge --no-edit " + integrateBranch + "`（冲突 ⇒ `git merge --abort` 并首行写 `ABORT: <原因>`，零写入）。",
		"3) 双轨 TDD：先可编译红测试并实测出红（贴 red 读数），再最小实现转绿（贴 green 读数）；禁删/放宽断言、吞异常、静默 SKIP；守卫须精准红在点名机制的断言行。",
		"4) 全量门禁唯一执行者：`" + gateCmd + "`（build→check→test→check:deep）必须全绿并贴退出码与汇总行；红不得提交。",
		"5) 生产路径可执行证据：构建产物 dist 在真实入口（hook / command / tool / 注入块）跑通的命令 + 退出码 + 输出摘要（落 " + evRoot + "/" + t.band + "/" + t.n + "/evidence/）；仅单测不算。",
		"6) 写集：" + t.writes + " —— 越界即停手写 `ABORT:`。>300 行警戒，>500 行新增须先抽同级模块，>800 行必须拆。",
		'7) 完成即：`git add -A && git commit -m "' + refOf(t) + ': <一句话>"`（一个 commit；禁 push、禁 merge 到 ' + integrateBranch + '、禁 rebase）；`onedev_comment({action:"add", ref:"' + refOf(t) + '", content:"<≤20 行事实：GATE 退出码 / 测试计数 / 变异红绿读数 / 生产证据命令+路径>"})`；同内容写 ' + evPath(t, "context.md") + "。不要关票（关票由合流步在 reviewer PASS 后做）。",
	].join("\n");
}

function workTask(t) {
	return [
		"【施工 · " + t.band + " lane】" + refOf(t) + " — " + t.title,
		"cwd: " + laneDir(t.band) + "（branch " + laneBranch(t.band) + "）  runTag: " + runTag,
		"写集：" + t.writes,
		"逐条自检票面 Done when（以票面原文为准）。",
		workerRules(t),
	].join("\n");
}

function reviewTask(t, round) {
	return [
		"【评审 · " + t.band + " lane · 第 " + round + " 轮】" + refOf(t),
		"cwd: " + laneDir(t.band) + "  runTag: " + runTag,
		"你是 fresh 只读评审（reviewer）。只做三件，禁做第四件：",
		"① 凭证验伪：读 " + evPath(t, "context.md") + " 与 evidence 目录，核对证据真伪（diff 自洽、可复算命令、无空跑假绿、变异是否真红）。",
		"② 偏离：`git show --stat HEAD` 与 `git status --porcelain` 是否 ⊆ 写集（" + t.writes + "）；越界即 FAIL。",
		"③ 意图对齐：票面 Done when 逐条对照生产调用链落点（file:line）；源码存在不算证据；把接线路由删掉后守卫必须红。",
		"禁重跑全量门禁 `npm run gate`（build→check→test→check:deep 四步链）；只允许定向单测、grep、node 探针、单点变异。禁改任何文件，禁 OneDev 写操作。",
		"首行必须写 `VERDICT: PASS` 或 `VERDICT: FAIL`；FAIL 附缺陷清单（file:line + 复现命令 + 期望/实际）。不代写代码。",
	].join("\n");
}

function fixTask(t, round) {
	return [
		"【返工 · " + t.band + " lane · 第 " + round + " 轮评审 FAIL】" + refOf(t),
		"cwd: " + laneDir(t.band) + "  runTag: " + runTag,
		"先读评审报告 " + evPath(t, "review-r" + round + ".md") + " 的缺陷清单逐条修：不得删/放宽断言、不得吞异常、不得 SKIP 假绿。",
		"修完重跑全量门禁 `" + gateCmd + "` 全绿并贴退出码，回填 " + evPath(t, "context.md") + "；一个 commit（message 带 " + refOf(t) + "），不关票。",
		workerRules(t),
	].join("\n");
}

function mergeTask(t) {
	return [
		"【串行合流 · " + refOf(t) + "】cwd: " + repo + "（" + integrateBranch + " = 集成分支；本刻唯一写者）",
		"前置：`git status --porcelain` 必须 0 行；记 PRE=$(git rev-parse HEAD)。",
		'1) `git merge --no-ff ' + laneBranch(t.band) + ' -m "merge(' + refOf(t) + '): ' + t.title + '"`；冲突 ⇒ `git merge --abort`，首行写 `MERGE: CONFLICT` 停，不猜不改。',
		"2) 合并态跑全量门禁 `" + gateCmd + "`；红 ⇒ `git reset --hard $PRE`，首行写 `MERGE: GATE_RED` + `ROLLBACK: $PRE`，停。",
		'3) 绿 ⇒ 回读 HEAD，OneDev 收口：`onedev_comment({action:"add", ref:"' + refOf(t) + '", content:"<≤20 行：评审 PASS + 合流 HEAD + gate 退出码>"})` 然后 `onedev_issue({action:"close", ref:"' + refOf(t) + '"})`。',
		"4) 报告首行必须裸写 `MERGE: OK`（或 CONFLICT / GATE_RED）；并写 `HEAD=<sha>`、`ROLLBACK_POINT=$PRE`、`GATE_EXIT=<n>` 各一行。",
		"禁：push、改判据、顺手重构、越界改文件。",
	].join("\n");
}

function bandReviewTask(band, round) {
	const list = band.tickets
		.map(function (n) {
			return "pi-bookmark#" + n;
		})
		.join("、");
	return [
		"【子地图意图偏离审查 · " + band.key + " band · 第 " + round + " 轮】",
		"cwd: " + repo + "（" + integrateBranch + " 已合入本带全部票）  runTag: " + runTag,
		"读地图 `pi-bookmark#1` 正文（Destination / Notes / Decisions so far）与本带全部施工票：" + list + " 的正文与评论。",
		"查四类：① Done when 被偷换/弱化 ② 承诺蒸发（票面承诺在实现里找不到落点）③ 跨票判据漂移 ④ Out of scope 越界。",
		"只读；禁改文件；禁重跑全量门禁（只可定向命令复核）。",
		"首行必须写 `VERDICT: PASS` 或 `VERDICT: FAIL`；FAIL 给 blocker / watch 分级 + file:line，不得以「票都关了」作为 PASS 理由。",
	].join("\n");
}

function bandRepairTask(band, round) {
	const list = band.tickets
		.map(function (n) {
			return "pi-bookmark#" + n;
		})
		.join("、");
	return [
		"【子地图意图偏离修复 lane · " + band.key + " band · 第 " + round + " 轮】",
		"cwd: " + repairDir() + "（branch " + repairBranch() + "）  runTag: " + runTag,
		"node_modules 缺失先 `npm install --no-audit --no-fund`；先 `git merge --no-edit " + integrateBranch + "` 并入集成（冲突 ⇒ abort + `ABORT:` 停手）。",
		"读审查报告 " + outPath("band-" + band.key + "-review-r" + round + ".md") + " 的 blocker 清单逐条修；只修偏离，不加功能、不扩 scope；对应票：" + list + "。",
		"修完全量门禁 `" + gateCmd + "` 全绿并贴退出码；一个 commit（message 带 blocker 摘要），不 push、不 merge 到 " + integrateBranch + "。",
	].join("\n");
}

function bandRepairMergeTask(band, round) {
	return [
		"【串行合流 · 修复 lane · " + band.key + " band r" + round + "】cwd: " + repo + "（" + integrateBranch + "）",
		"前置 `git status --porcelain` 0 行；记 PRE=$(git rev-parse HEAD)。",
		'1) `git merge --no-ff ' + repairBranch() + ' -m "fix(' + band.key + ' band r' + round + '): 意图偏离修复"`；冲突 ⇒ abort + `MERGE: CONFLICT` 停。',
		"2) 合并态全量门禁 `" + gateCmd + "`；红 ⇒ reset --hard $PRE + `MERGE: GATE_RED` 停。",
		"3) 绿 ⇒ 首行裸写 `MERGE: OK`，写 `HEAD=<sha>`、`GATE_EXIT=<n>`。",
	].join("\n");
}

function mapReviewTask(round) {
	return [
		"【整图意图偏离审查 · pi-bookmark#1 · 第 " + round + " 轮】",
		"cwd: " + repo + "（" + integrateBranch + " 已合入全部施工票）  runTag: " + runTag,
		"读地图 `pi-bookmark#1` 正文（Destination / Notes / Decisions so far / Out of scope）与全部施工票（#18–#30）的正文与评论。",
		"查四类：① Done when 被偷换/弱化 ② 承诺蒸发 ③ 跨票判据漂移 ④ Out of scope 越界。",
		"只读；禁改文件；禁重跑全量门禁（只可定向命令复核）。",
		"首行必须写 `VERDICT: PASS` 或 `VERDICT: FAIL`；FAIL 给 blocker / watch 分级 + file:line。",
	].join("\n");
}

function mapRepairTask(round) {
	return [
		"【整图意图偏离修复 lane · 第 " + round + " 轮】",
		"cwd: " + repairDir() + "（branch " + repairBranch() + "）  runTag: " + runTag,
		"node_modules 缺失先 `npm install --no-audit --no-fund`；先 `git merge --no-edit " + integrateBranch + "` 并入集成（冲突 ⇒ abort + `ABORT:` 停手）。",
		"读审查报告 " + outPath("map-review-r" + round + ".md") + " 的 blocker 清单逐条修；只修偏离，不加功能、不扩 scope。",
		"修完全量门禁 `" + gateCmd + "` 全绿并贴退出码；一个 commit，不 push、不 merge 到 " + integrateBranch + "。",
	].join("\n");
}

function mapRepairMergeTask(round) {
	return [
		"【串行合流 · 整图修复 r" + round + "】cwd: " + repo + "（" + integrateBranch + "）",
		"前置 `git status --porcelain` 0 行；记 PRE=$(git rev-parse HEAD)。",
		'1) `git merge --no-ff ' + repairBranch() + ' -m "fix(map r' + round + '): 整图意图偏离修复"`；冲突 ⇒ abort + `MERGE: CONFLICT` 停。',
		"2) 合并态全量门禁 `" + gateCmd + "`；红 ⇒ reset --hard $PRE + `MERGE: GATE_RED` 停。",
		"3) 绿 ⇒ 首行裸写 `MERGE: OK`，写 `HEAD=<sha>`、`GATE_EXIT=<n>`。",
	].join("\n");
}

// ---- 依赖门（每票一个 gate：该票合流完成后 resolve） -----------------------------------
const gates = {};
TICKETS.forEach(function (t) {
	let resolve;
	const promise = new Promise(function (res) {
		resolve = res;
	});
	gates[t.n] = { promise: promise, resolve: resolve };
});

// ---- 串行队列：所有 merge 一次一条；band 审查/修复串行 --------------------------------
let mergeTail = Promise.resolve();
function enqueueMerge(fn) {
	const run = mergeTail.then(fn);
	mergeTail = run.then(
		function () {},
		function () {}
	);
	return run;
}
let reviewTail = Promise.resolve();
function enqueueReview(fn) {
	const run = reviewTail.then(fn);
	reviewTail = run.then(
		function () {},
		function () {}
	);
	return run;
}

// ---- 每票流水线：work → review ⇄ fix → merge（串行） -----------------------------------
function mergeTicket(t) {
	return enqueueMerge(function () {
		return safeRun("pb-" + t.n + "-merge", {
			agent: "delegate",
			cwd: repo,
			task: mergeTask(t),
			output: evPath(t, "merge.md"),
			label: "merge " + refOf(t),
		}).then(function (m) {
			if (!m || m.ok !== true) {
				return { ok: false, ref: refOf(t), reason: "merge-failed", error: String((m && m.error) || "") };
			}
			const st = mergeStatusOf(txt(m));
			if (st !== "OK") return { ok: false, ref: refOf(t), reason: "merge-" + (st || "unparsed") };
			return { ok: true, ref: refOf(t) };
		});
	});
}

function reviewLoop(t, round) {
	return safeRun("pb-" + t.n + "-review-r" + round, {
		agent: "reviewer",
		cwd: laneDir(t.band),
		task: reviewTask(t, round),
		output: evPath(t, "review-r" + round + ".md"),
		label: "review " + refOf(t) + " r" + round,
	}).then(function (r) {
		if (!r || r.ok !== true) return { ok: false, ref: refOf(t), reason: "review-failed", round: round };
		const v = verdictOf(txt(r));
		if (v === "PASS") return mergeTicket(t);
		if (round >= MAX_TICKET_ROUNDS) {
			return { ok: false, ref: refOf(t), reason: "review-fail", verdict: v || "MISSING", round: round };
		}
		return safeRun("pb-" + t.n + "-fix-r" + round, {
			agent: "worker",
			cwd: laneDir(t.band),
			task: fixTask(t, round),
			output: evPath(t, "fix-r" + round + ".md"),
			label: "fix " + refOf(t) + " r" + round,
		}).then(function (fx) {
			if (!fx || fx.ok !== true) return { ok: false, ref: refOf(t), reason: "fix-failed", round: round };
			if (hasAbort(txt(fx))) return { ok: false, ref: refOf(t), reason: "fix-abort", round: round };
			return reviewLoop(t, round + 1);
		});
	});
}

function ticketPipeline(t) {
	return safeRun("pb-" + t.n + "-work", {
		agent: "worker",
		cwd: laneDir(t.band),
		task: workTask(t),
		output: evPath(t, "worker.md"),
		label: "work " + refOf(t),
	}).then(function (w) {
		if (!w || w.ok !== true) {
			return { ok: false, ref: refOf(t), reason: "worker-failed", error: String((w && w.error) || "") };
		}
		if (hasAbort(txt(w))) return { ok: false, ref: refOf(t), reason: "worker-abort" };
		return reviewLoop(t, 1);
	});
}

// ---- 子地图（band）意图偏离审查 → FAIL → 修复 lane → 重审 ------------------------------
function bandReviewFlow(band, round) {
	return safeRun("pb-band-" + band.key + "-review-r" + round, {
		agent: "reviewer",
		cwd: repo,
		task: bandReviewTask(band, round),
		output: outPath("band-" + band.key + "-review-r" + round + ".md"),
		label: "band-review " + band.key + " r" + round,
	}).then(function (r) {
		if (!r || r.ok !== true) return { band: band.key, ok: false, reason: "band-review-failed", rounds: round };
		const v = verdictOf(txt(r));
		if (v === "PASS") return { band: band.key, ok: true, rounds: round, verdict: "PASS" };
		if (round >= MAX_BAND_ROUNDS) {
			return { band: band.key, ok: false, reason: "band-review-fail", rounds: round, verdict: v || "MISSING" };
		}
		return safeRun("pb-band-" + band.key + "-repair-r" + round, {
			agent: "worker",
			cwd: repairDir(),
			task: bandRepairTask(band, round),
			output: outPath("band-" + band.key + "-repair-r" + round + ".md"),
			label: "band-repair " + band.key + " r" + round,
		}).then(function (w) {
			if (!w || w.ok !== true) return { band: band.key, ok: false, reason: "repair-failed", rounds: round };
			if (hasAbort(txt(w))) return { band: band.key, ok: false, reason: "repair-abort", rounds: round };
			return enqueueMerge(function () {
				return safeRun("pb-band-" + band.key + "-merge-r" + round, {
					agent: "delegate",
					cwd: repo,
					task: bandRepairMergeTask(band, round),
					output: outPath("band-" + band.key + "-merge-r" + round + ".md"),
					label: "band-repair-merge " + band.key + " r" + round,
				}).then(function (m) {
					if (!m || m.ok !== true) return { ok: false };
					return { ok: mergeStatusOf(txt(m)) === "OK" };
				});
			}).then(function (m) {
				if (!(m && m.ok === true)) return { band: band.key, ok: false, reason: "repair-merge-failed", rounds: round };
				return bandReviewFlow(band, round + 1);
			});
		});
	});
}

function enqueueBandReview(band) {
	return enqueueReview(function () {
		return bandReviewFlow(band, 1);
	});
}

// ---- 循环 lane：票按带内顺序推进，依赖门 wait → 施工 → 门 state ---------------------------------
function runBand(band) {
	function next(idx) {
		if (idx >= band.tickets.length) {
			if (!band.review) return Promise.resolve({ band: band.key, ok: true, rounds: 0 });
			return enqueueBandReview(band);
		}
		const t = ticketByN[band.tickets[idx]];
		const waits = t.deps.map(function (d) {
			return gates[d].promise;
		});
		return Promise.all(waits).then(function (depRes) {
			const blocked = depRes.some(function (r) {
				return !(r && r.ok === true);
			});
			if (blocked) {
				const failed = { ok: false, ref: refOf(t), reason: "dependency-failed" };
				gates[t.n].resolve(failed);
				return { band: band.key, ok: false, failed: failed, rounds: 0 };
			}
			return ticketPipeline(t).then(function (res) {
				gates[t.n].resolve(res);
				if (!(res && res.ok === true)) return { band: band.key, ok: false, failed: res, rounds: 0 };
				return next(idx + 1);
			});
		});
	}
	return next(0);
}

// ---- 主流程：5 条 band lane 并行 → 全绿才进整图审查 -------------------------------------
const bandOutcomes = await Promise.all(
	BANDS.map(function (band) {
		return runBand(band);
	})
);
const allBandsOk = bandOutcomes.every(function (b) {
	return b && b.ok === true;
});
const summary = bandOutcomes.map(function (b) {
	return {
		band: b.band,
		ok: b.ok === true,
		rounds: b.rounds || 0,
		reason: b.reason || "",
		ref: (b.failed && b.failed.ref) || "",
	};
});

if (!allBandsOk) {
	return { ok: false, status: "HALTED", runTag: runTag, bands: summary };
}

function mapReviewLoop(round) {
	return safeRun("pb-map-review-r" + round, {
		agent: "reviewer",
		cwd: repo,
		task: mapReviewTask(round),
		output: outPath("map-review-r" + round + ".md"),
		label: "map-review r" + round,
	}).then(function (r) {
		if (!r || r.ok !== true) return { ok: false, status: "MAP_REVIEW_FAILED", round: round };
		const v = verdictOf(txt(r));
		if (v === "PASS") return { ok: true, status: "DONE", verdict: "PASS", round: round };
		if (round >= MAX_MAP_ROUNDS) return { ok: false, status: "MAP_REVIEW_FAIL", verdict: v || "MISSING", round: round };
		return safeRun("pb-map-repair-r" + round, {
			agent: "worker",
			cwd: repairDir(),
			task: mapRepairTask(round),
			output: outPath("map-repair-r" + round + ".md"),
			label: "map-repair r" + round,
		}).then(function (w) {
			if (!w || w.ok !== true) return { ok: false, status: "MAP_REPAIR_FAILED", round: round };
			if (hasAbort(txt(w))) return { ok: false, status: "MAP_REPAIR_ABORT", round: round };
			return enqueueMerge(function () {
				return safeRun("pb-map-merge-r" + round, {
					agent: "delegate",
					cwd: repo,
					task: mapRepairMergeTask(round),
					output: outPath("map-merge-r" + round + ".md"),
					label: "map-repair-merge r" + round,
				}).then(function (m) {
					if (!m || m.ok !== true) return { ok: false };
					return { ok: mergeStatusOf(txt(m)) === "OK" };
				});
			}).then(function (m) {
				if (!(m && m.ok === true)) return { ok: false, status: "MAP_REPAIR_MERGE_FAILED", round: round };
				return mapReviewLoop(round + 1);
			});
		});
	});
}

const mapOutcome = await mapReviewLoop(1);

return {
	ok: mapOutcome.ok === true,
	status: mapOutcome.status,
	runTag: runTag,
	bands: summary,
	map: mapOutcome,
};
