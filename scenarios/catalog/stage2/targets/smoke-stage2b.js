/**
 * stage2b · pi-bookmark 续跑载体（#36/#37 已出 lane，#38 未做；前置门禁按 #39 修正）
 * 修正点（pi-bookmark#39）：合流前置 = 跟踪面 0 改动（`git status --porcelain --untracked-files=no`）+ 既有未跟踪清单 U0 前后逐字节一致；
 *   U0 = 宿主夹具 .pi/workflows/*.js + 环境遗留 pnpm-lock.yaml / pnpm-workspace.yaml（禁 git add、禁删除、禁移动）。
 * 形状：merge-a（36→37）→ #38 依赖 lane（先 merge main）→ merge-b（38）→ fresh reviewer 子地图审查（#36/#37/#38/#39）⇄ 有界修复 lane。
 * 纪律：lane 成功 = 首行 `DONE:` + 正文 `GATE_EXIT=0` + 无 `ABORT:`；reviewer 必须给齐四票 TICKET_VERDICT。
 * 只用 runs.run / Promise 链 / top-level await；禁 model / timeoutMs / runs.lanes；禁嵌套 async。
 * args: { runTag, session: { project, repoCwd, laneRoot, evidenceRoot, integrateBranch, gateCmd } }
 */

const s = (args && args.session) || {};
const runTag = args && args.runTag ? String(args.runTag) : "pb6b";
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
const TICKETS = ["36", "37", "38", "39"];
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

const PRECONDITION = [
	"前置（pi-bookmark#39 修正后口径）：",
	"  a) `git status --porcelain --untracked-files=no` 必须 0 行（跟踪面不得有改动/暂存）；",
	"  b) 起手 `git ls-files --others --exclude-standard | sort > /tmp/u0.txt` 记录既有未跟踪清单 U0（含宿主夹具 .pi/workflows/*.js 与 pnpm-lock.yaml、pnpm-workspace.yaml）；结束时同一命令输出必须与 U0 **逐行一致**（禁新增、禁删除、禁移动、禁 git add 这些文件）；",
	"  c) 冲突 ⇒ `git merge --abort` + 首行 `MERGE: CONFLICT` 停。",
].join("\n");

// ---- 任务书 ---------------------------------------------------------------------------
function mergeTask(label, branches, msgs, probe) {
	const steps = branches
		.map(function (b, i) {
			return "  " + (i + 1) + ") `git merge --no-ff " + b + " -m \"" + msgs[i] + "\"`";
		})
		.join("\n");
	return [
		"【串行合流 · " + label + " · 本刻唯一写者】cwd: " + repo + "（" + integrateBranch + "）  runTag: " + runTag,
		"记录 PRE=$(git rev-parse HEAD)。",
		PRECONDITION,
		steps,
		"2) 合并态跑 `" + gateCmd + "`；红 ⇒ `git reset --hard $PRE` + 首行 `MERGE: GATE_RED` + `ROLLBACK: $PRE` 停。",
		"3) 生产路径二次实算要点：" + probe + "（贴命令与退出码）。",
		"4) 首行必须裸写 `MERGE: OK`（或 CONFLICT / GATE_RED）；并写 `HEAD=<sha>`、`ROLLBACK_POINT=$PRE`、`GATE_EXIT=<n>`（必须 0）、`UNTRACKED_UNCHANGED=yes|no` 各一行。",
		"5) 不要关票、不要评论关单。禁：push、改判据、顺手重构、越界改文件、删除或 git add 既有未跟踪文件。",
	].join("\n");
}

function work38Task() {
	return [
		"【施工 · lane lane/pb6-38】" + project + "#38 — footer 整梯条徽标 ▁▄▆█（无字母无数字、同值不重发、shutdown 清空）+ /bookmark-status 只读字段化命令；依赖 #36 已合入 main 的段键与 gen",
		"cwd: " + LANE38 + "（branch lane/pb6-38）  runTag: " + runTag,
		"1) 直读工单：`onedev_issue({action:\"get\", ref:\"" + project + "#38\"})` 与 `onedev_comment({action:\"list\", ref:\"" + project + "#38\"})`；票面 Question/Work/Done when 是唯一事实源。先 `onedev_issue({action:\"claim\", ref:\"" + project + "#38\"})`。",
		"2) worktree 无依赖先 `npm install --no-audit --no-fund`；**开工前必须** `git merge --no-edit " + integrateBranch + "`（拿走 #36 的段键账本与 #37 的日志分级；冲突 ⇒ `git merge --abort` + 首行 `ABORT:` 停手）。",
		"3) 双轨 TDD：先写可编译守卫测试实测因目标行为缺失而红，再最小实现转绿；不得删/放宽断言、吞异常、静默 SKIP；'Every/All' 全域扫描，禁 break/前 N/行区间哨兵。",
		"4) 全量门禁唯一执行者：`" + gateCmd + "`（build→check→test→check:deep）全绿，贴退出码与汇总行。",
		"5) 生产路径可执行证据：真实入口命令 + 退出码 + 输出摘要，落 " + evRoot + "/t38/evidence/，摘要写 " + evRoot + "/t38/context.md。",
		"6) 写集仅限本票修复面与其守卫测试；越界重构禁止。单文件 ≤300 行，单次落盘 ≤200 行。",
		"7) 完成即 `git add -A && git commit -m \"" + project + "#38: <一句话>" + "\"`（一个 commit；禁 push、禁 merge 到 " + integrateBranch + "）；`onedev_comment({action:\"add\", ref:\"" + project + "#38\", content:\"<≤20 行事实骨架>\"})`；不要关票。",
		"8) **完工声明（硬性）**：首行裸写 `DONE:`（未完成或门禁未跑 ⇒ 改首行 `ABORT: <原因>` 并停手）；正文逐行给 `GATE_EXIT=<n>`（必须 0）、`COMMIT=<sha>`、`GUARD_RED=<红测试名 + 断言行>`、`EVIDENCE=<命令 + 退出码>`。",
	].join("\n");
}

function reviewTask(round) {
	return [
		"【子地图意图偏离审查 · " + project + " 四票（#" + "36/#" + "37/#" + "38/#" + "39）· 第 " + round + " 轮】",
		"cwd: " + repo + "（" + integrateBranch + " 已合入全部施工分支）  runTag: " + runTag,
		"读四票正文+全部评论：`" + project + "#36`（/bookmark-next + 换代即换段键）、`" + project + "#37`（日志分级与例行复验去重）、`" + project + "#38`（footer 整梯条 + /bookmark-status）、`" + project + "#39`（合流前置门禁修正），以及 " + evRoot + " 下 t36/t37/t38 的 evidence 与本轮各报告。查四类：",
		"① 凭证验伪：证据是否真跑（可复算命令 + 退出码 + 计数）；守卫红是否真红在点名机制的断言行；有无空跑假绿。",
		"② 偏离：`git log --stat PRE..HEAD` 与各 commit `git show --stat` ⊆ 各票写集；无删弱断言、无吞异常/静默 SKIP；既有未跟踪文件（.pi/、pnpm-*）未被 git add 或删除。",
		"③ 意图对齐：Done when 逐条对到生产调用链 file:line（#36 同段 rank 永不降 + 换代换段键 + cancelled 事务性；#37 稳态例行复验 0 条 + warn 分级 + 事件名分层；#38 徽标 /^[^A-Za-z0-9]*$/ 且宽度 4 + 同值不重发 + shutdown 清空 + status 零写；#39 前置口径落在新载体且合流在跟踪面 0 改动下完成）。",
		"④ 跨票耦合：#38 徽标/代次读 #36 段键与 gen 单一事实源；#37 事件名覆盖 #36 换代事件；docs 与 skill 命令表与实现同步；合流前置不再误伤既有未跟踪基线。",
		"禁重跑全量门禁（build→check→test→check:deep 整链）；只可定向单测、grep、node 探针。禁改任何文件，禁 OneDev 写操作。",
		"首行必须写 `VERDICT: PASS` 或 `VERDICT: FAIL`；随后必须给齐四行 `TICKET_VERDICT " + project + "#36: PASS|FAIL` / `#" + "37` / `#" + "38` / `#" + "39`（各自完整写成 `TICKET_VERDICT " + project + "#NN: PASS|FAIL`）；FAIL 附缺陷清单（file:line + 复现命令）。",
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
function mergeGroup(label, key, branches, msgs, probe) {
	return safeRun(key, {
		agent: "delegate",
		cwd: repo,
		task: mergeTask(label, branches, msgs, probe),
		output: evRoot + "/" + key + ".md",
		label: "merge " + label,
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

function work38() {
	return safeRun("pb6b-38-work", {
		agent: "worker",
		cwd: LANE38,
		task: work38Task(),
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
	return safeRun("pb6b-map-review-r" + round, {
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
		return safeRun("pb6b-repair-r" + round, {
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
				"pb6b-merge-r" + round,
				[repairBranch],
				["fix(map r" + round + "): " + project + " 子地图意图偏离修复"],
				"修复合流后复跑审查 blocker 清单中的生产探针"
			).then(function (m) {
				if (!m.ok) return { ok: false, status: "REPAIR_MERGE_FAILED", round: round, per: per };
				return mapLoop(round + 1);
			});
		});
	});
}

const trail = [];

const mergeA = await mergeGroup(
	"#36+#37 续跑",
	"pb6b-merge-a",
	["lane/pb6-36", "lane/pb6-37"],
	[
		"merge(pi-bookmark#36): 命令合并 /bookmark-next + 换代即换段键（删 resetTier）",
		"merge(pi-bookmark#37): 日志分级与例行指针复验去重 + 事件名分层",
	],
	"同段 rank 永不降 + 换代换段键（段 #0→#1、gen 递增）；例行指针复验稳态 0 条、计数变化那一轮恰 1 条"
);
trail.push({ step: "merge:36,37", ok: mergeA.ok === true, reason: mergeA.reason });
if (!mergeA.ok) return { ok: false, status: "HALTED", stage: "merge-36-37", runTag: runTag, merge: mergeA, trail: trail };

const lane38 = await work38();
trail.push({ step: "lane:38", ok: lane38.ok === true, firstLine: lane38.firstLine });
if (!lane38.ok) return { ok: false, status: "HALTED", stage: "lane-38", runTag: runTag, lane38: lane38, trail: trail };

const mergeB = await mergeGroup(
	"#38",
	"pb6b-merge-b",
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
	merges: [mergeA, mergeB],
	lane38: lane38,
	mapReview: review,
	trail: trail,
};
