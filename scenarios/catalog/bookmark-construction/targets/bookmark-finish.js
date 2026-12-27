/**
 * pi-bookmark 收尾施工载体（地图 pi-bookmark#1 · 剩余：#28 修复 → surface band 审查 → #30 验收 → 整图审查）。
 *
 * 形状：串行 5 段（#28 fix ⇄ review → merge → band-surface review ⇄ repair → #30 ⇄ review → merge → map review ⇄ repair）。
 * 纪律：worker = 直读工单 + 施工 + 全量门禁 + 生产路径可执行证据；
 *       reviewer = 只做凭证验伪 / 偏离 / 意图对齐，不重跑全量门禁；
 *       合流 delegate = 串行单写者（merge --no-ff + 全量门禁 + OneDev close）。
 * 只用 runs.run / Promise 链 / top-level await；禁 model / timeoutMs；禁嵌套 async。
 *
 * args: { runTag, session: { repoCwd, laneRoot, evidenceRoot, integrateBranch, gateCmd } }
 */

const s = (args && args.session) || {};
const runTag = args && args.runTag ? String(args.runTag) : "pb2";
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
const surfaceDir = laneRoot + "/pb-surface";
const acceptDir = laneRoot + "/pb-acceptance";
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
function fix28Task(round) {
	return [
		"【#28 修复 · surface lane · 第 " + round + " 轮】pi-bookmark#28 — 合并态门禁红修复（跨票 census 符号碰撞）",
		"cwd: " + surfaceDir + "（branch feat/pb-surface）  runTag: " + runTag,
		"写集：src/surface/**、test/**（**不得**改 test/ops-wiring-census.test.ts 与 test/signals2-wiring-census.test.ts 一字；不得改 src/ops/**、src/signals/**、src/core/**）",
		"【背景】feat/pb-surface 合入 main 后 gate 红 3 条（见 " + evRoot + "/surface/28/merge.md）：",
		"  1) ops census 双向对账 unregistered: src/surface/blocks.ts、test/surface-blocks.test.ts、test/surface-inject-census.test.ts",
		"  2) ops census 域外同形反证: src/surface/blocks.ts 命中 DUE_LIST_TITLE / DUE_LIST_HINT",
		"  3) signals2 census 双向对账 unregistered: src/surface/blocks.ts、test/surface-blocks.test.ts",
		"  根因：surface blocks.ts 与 ops-2 / signals-2 事实符号同名或子串碰撞（PROBE_BLOCK_TITLE · DUE_LIST_TITLE · DUE_LIST_HINT · renderDueListBlock 含 renderDueList）。",
		"【裁决修法（照做，勿另择）】",
		"  a) src/surface/blocks.ts 改名消碰撞：PROBE_BLOCK_TITLE→PROBE_TITLE；DUE_LIST_TITLE→DUE_BLOCK_TITLE；DUE_LIST_HINT→DUE_BLOCK_HINT；renderDueListBlock→renderDueBlock（字面量 / golden 文本一字不改）。",
		"  b) 同步改 test/surface-blocks.test.ts、test/surface-inject-census.test.ts 的名字与导入（断言逐字保持，不得删弱）。",
		"  c) 先 `git merge --no-edit main`。**冲突授权**：src/surface/hooks.ts 会 3 处冲突（头注释 / 类型导入+HookHost / session_start·turn_start·agent_settled 钩子体）——授权手工语义合并（不得 abort）：",
		"     · 以 main 侧为基：保留 ops-3 委派 imports（../ops/escalation-gate.js、../ops/handoff.js、../ops/session-hooks.js）、re-export（HANDOFF_SELF_DISPATCH / flushOnShutdown / recordTreeRollback）、`beforeCompactResult()`、`recordTreeRollback(...)`、`flushOnShutdown(...)`、agent_settled 门控（`settleEscalation(...).dispatch` 才 `handoffSelfDispatch()`）；",
		'     · 叠加 surface-2（#28）注入面接线：`import type { CustomMessagePayload } from "./inject.js"`、`import { createTurnInjectionHandler } from "./trigger.js"`、HookHost 加 `sendMessage`、`const turnInjection = createTurnInjectionHandler()`、`const sendMessage = typeof api.sendMessage === "function" ? (m: CustomMessagePayload) => api.sendMessage(m) : undefined`、session_start 加 `turnInjection.reset(sessionIdOf(ctx))`、turn_start 改 `turnInjection.handle({ store: resolveStore(source), sessionId: sessionIdOf(ctx), ...(sendMessage === undefined ? {} : { sendMessage }) })`；',
		'     · 删掉 feat 侧本地重复实现（recordTreeRollback / flushOnShutdown / HANDOFF_SELF_DISPATCH 常量）与未用 type import（SessionBeforeCompactResult / SessionTreeEvent）；头注释合并两边要点，且不得出现 setSeenVersion( / appendHistory( / cancel: true / topic: "session_shutdown" / type: "tree_rollback" 字面量（test/surface-hooks.test.ts 有断言）。',
		"  c2) 合并完成后 `" + gateCmd + "` 复现 3 条 census 红 → 按 a)/b) 改名修 → `" + gateCmd + "` 全绿（贴退出码与汇总行）；若 main 侧 test/surface-hooks.test.ts 断言与新接线不符，按新接线更新该断言（不得删弱其它断言）。",
		"  d) 一个 commit（message 带 pi-bookmark#28）；`onedev_comment({action:\"add\", ref:\"pi-bookmark#28\", content:\"<≤20 行事实>\"})`；回填 " + evRoot + "/surface/28/context.md；不关票。",
	].join("\n");
}

function fix28ReviewTask(round) {
	return [
		"【评审 · #28 修复 · 第 " + round + " 轮】pi-bookmark#28",
		"cwd: " + surfaceDir + "  runTag: " + runTag,
		"你是 fresh 只读评审（reviewer）。只做三件：",
		"① 凭证验伪：读 " + evRoot + "/surface/28/context.md 与 evidence，核对 gate 日志与复现命令真伪（无空跑假绿）。",
		"② 偏离：`git show --stat HEAD` ⊆ {src/surface/**, test/**}；旧 census 两文件（test/ops-wiring-census.test.ts、test/signals2-wiring-census.test.ts）未改。",
		"③ 意图对齐：3 条红是否真消（定向跑那 2 个 census 文件即可）；golden 文本逐字未改、断言未被删弱。",
		"禁重跑全量门禁（build→check→test→check:deep 四步链）；只可定向单测、grep、node 探针。禁改任何文件，禁 OneDev 写操作。",
		"首行必须写 `VERDICT: PASS` 或 `VERDICT: FAIL`；FAIL 附缺陷清单（file:line + 复现命令）。",
	].join("\n");
}

function mergeTask(ticket, branch, title) {
	return [
		"【串行合流 · pi-bookmark#" + ticket + "】cwd: " + repo + "（" + integrateBranch + "；本刻唯一写者）",
		"前置：`git status --porcelain` 必须 0 行；记 PRE=$(git rev-parse HEAD)。",
		'1) `git merge --no-ff ' + branch + ' -m "merge(pi-bookmark#' + ticket + '): ' + title + '"`；冲突 ⇒ `git merge --abort` + 首行 `MERGE: CONFLICT` 停。',
		"2) 合并态跑 `" + gateCmd + "`；红 ⇒ `git reset --hard $PRE` + 首行 `MERGE: GATE_RED` + `ROLLBACK: $PRE` 停。",
		'3) 绿 ⇒ 回读 HEAD；`onedev_comment({action:"add", ref:"pi-bookmark#' + ticket + '", content:"<≤20 行：评审 PASS + 合流 HEAD + gate 退出码>"})` 然后 `onedev_issue({action:"close", ref:"pi-bookmark#' + ticket + '"})`。',
		"4) 首行必须裸写 `MERGE: OK`（或 CONFLICT / GATE_RED）；并写 `HEAD=<sha>`、`ROLLBACK_POINT=$PRE`、`GATE_EXIT=<n>` 各一行。",
		"禁：push、改判据、顺手重构、越界改文件。",
	].join("\n");
}

function bandSurfaceReviewTask(round) {
	return [
		"【子地图意图偏离审查 · surface band · 第 " + round + " 轮】",
		"cwd: " + repo + "（" + integrateBranch + " 已合入本带全部票）  runTag: " + runTag,
		"读地图 `pi-bookmark#1` 正文（Destination / Notes / Decisions so far / Out of scope）与本带全部施工票：pi-bookmark#29、pi-bookmark#27、pi-bookmark#28 的正文与全部评论。",
		"查四类：① Done when 被偷换/弱化 ② 承诺蒸发 ③ 跨票判据漂移 ④ Out of scope 越界。",
		"只读；禁改文件；禁重跑全量门禁（只可定向命令复核）。",
		"首行必须写 `VERDICT: PASS` 或 `VERDICT: FAIL`；FAIL 给 blocker / watch 分级 + file:line。",
	].join("\n");
}

function bandSurfaceRepairTask(round) {
	return [
		"【子地图意图偏离修复 lane · surface band · 第 " + round + " 轮】",
		"cwd: " + repairDir + "（branch feat/pb-repair）  runTag: " + runTag,
		"node_modules 缺失先 `npm install --no-audit --no-fund`；先 `git merge --no-edit " + integrateBranch + "`（冲突 ⇒ abort + `ABORT:` 停手）。",
		"读审查报告 " + evRoot + "/band-surface-review-r" + round + ".md 的 blocker 清单逐条修；只修偏离，不加功能、不扩 scope；对应票：pi-bookmark#27、pi-bookmark#28、pi-bookmark#29。",
		"修完 `" + gateCmd + "` 全绿并贴退出码；一个 commit；不 push、不 merge 到 " + integrateBranch + "。",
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

function work30Task() {
	return [
		"【施工 · acceptance lane】pi-bookmark#30 — 验收：冷启动接管测试（机械校验 + S 检验 M）+ 文档落盘",
		"cwd: " + acceptDir + "（branch feat/pb-acceptance）  runTag: " + runTag,
		"写集：docs/**、skills/bookmark/**、test/**",
		"【硬纪律】",
		'1) 直读工单：`onedev_issue({action:"get", ref:"pi-bookmark#30", include:"description"})`；先 `onedev_issue({action:"claim", ref:"pi-bookmark#30"})`；依据评论 `onedev_comment({action:"list", ref:"pi-bookmark#30"})`。票面 Done when = 唯一事实源。',
		"2) node_modules 缺失先 `npm install --no-audit --no-fund`；开工前 `git merge --no-edit " + integrateBranch + "`（冲突 ⇒ abort + 首行 `ABORT:` 停手）。",
		"3) 双轨 TDD：先可编译红测试实测红，再最小实现转绿；不得删/放宽断言、吞异常、静默 SKIP。",
		"4) 全量门禁唯一执行者：`" + gateCmd + "`（build→check→test→check:deep）全绿并贴退出码与汇总行。",
		"5) 生产路径可执行证据：真实入口（hook / command / tool / 注入块）命令 + 退出码 + 输出摘要，落 " + evRoot + "/acceptance/30/evidence/。",
		'6) 完成即：`git add -A && git commit -m "pi-bookmark#30: <一句话>"`（一个 commit；禁 push、禁 merge 到 ' + integrateBranch + '）；`onedev_comment({action:"add", ref:"pi-bookmark#30", content:"<≤20 行事实>"})`；同内容写 ' + evRoot + "/acceptance/30/context.md；不要关票。",
	].join("\n");
}

function review30Task(round) {
	return [
		"【评审 · acceptance lane · 第 " + round + " 轮】pi-bookmark#30",
		"cwd: " + acceptDir + "  runTag: " + runTag,
		"你是 fresh 只读评审（reviewer）。只做三件：",
		"① 凭证验伪：读 " + evRoot + "/acceptance/30/context.md 与 evidence，核对证据真伪（可复算、无空跑假绿）。",
		"② 偏离：`git show --stat HEAD` ⊆ 写集（docs/**、skills/bookmark/**、test/**）；越界即 FAIL。",
		"③ 意图对齐：票面 Done when 逐条对照（S 检验 M 3/3 + 文档落盘含 pi-bookmark.json 配置块与未配置态）；源码存在不算证据。",
		"禁重跑全量门禁（build→check→test→check:deep 四步链）；只可定向单测、grep、node 探针。禁改任何文件，禁 OneDev 写操作。",
		"首行必须写 `VERDICT: PASS` 或 `VERDICT: FAIL`；FAIL 附缺陷清单（file:line + 复现命令）。",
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
		"cwd: " + repairDir + "（branch feat/pb-repair）  runTag: " + runTag,
		"node_modules 缺失先 `npm install --no-audit --no-fund`；先 `git merge --no-edit " + integrateBranch + "`（冲突 ⇒ abort + `ABORT:` 停手）。",
		"读审查报告 " + evRoot + "/map-review-r" + round + ".md 的 blocker 清单逐条修；只修偏离，不加功能、不扩 scope。",
		"修完 `" + gateCmd + "` 全绿并贴退出码；一个 commit；不 push、不 merge 到 " + integrateBranch + "。",
	].join("\n");
}

// ---- 串行小工具（本脚本全程串行：直接 await，无队列） ---------------------------------
function mergeRun(key, ticket, branch, title, outName) {
	return safeRun(key, {
		agent: "delegate",
		cwd: repo,
		task: mergeTask(ticket, branch, title),
		output: evRoot + "/" + outName,
		label: "merge pi-bookmark#" + ticket,
	}).then(function (m) {
		if (!m || m.ok !== true) return { ok: false, reason: "merge-failed" };
		const st = mergeStatusOf(txt(m));
		return { ok: st === "OK", reason: st === "OK" ? "" : "merge-" + (st || "unparsed") };
	});
}
function repairMergeRun(key, label, title, outName) {
	return safeRun(key, {
		agent: "delegate",
		cwd: repo,
		task: repairMergeTask(label, title),
		output: evRoot + "/" + outName,
		label: "repair-merge " + label,
	}).then(function (m) {
		if (!m || m.ok !== true) return { ok: false };
		return { ok: mergeStatusOf(txt(m)) === "OK" };
	});
}

// ---- 1) #28 修复 ⇄ 评审 ---------------------------------------------------------------
function fix28Loop(round) {
	return safeRun("pb2-fix28-work-r" + round, {
		agent: "worker",
		cwd: surfaceDir,
		task: fix28Task(round),
		output: evRoot + "/surface/28/fix-worker-r" + round + ".md",
		label: "fix #28 r" + round,
	}).then(function (w) {
		if (!w || w.ok !== true) return { ok: false, stage: "fix28-work", round: round };
		if (hasAbort(txt(w))) return { ok: false, stage: "fix28-abort", round: round };
		return safeRun("pb2-fix28-review-r" + round, {
			agent: "reviewer",
			cwd: surfaceDir,
			task: fix28ReviewTask(round),
			output: evRoot + "/surface/28/fix-review-r" + round + ".md",
			label: "review #28 fix r" + round,
		}).then(function (r) {
			if (!r || r.ok !== true) return { ok: false, stage: "fix28-review", round: round };
			const v = verdictOf(txt(r));
			if (v === "PASS") return { ok: true, round: round };
			if (round >= MAX_ROUNDS) return { ok: false, stage: "fix28-review-fail", round: round, verdict: v };
			return fix28Loop(round + 1);
		});
	});
}

// ---- 2) band surface 审查 ⇄ 修复 -------------------------------------------------------
function bandSurfaceLoop(round) {
	return safeRun("pb2-band-surface-review-r" + round, {
		agent: "reviewer",
		cwd: repo,
		task: bandSurfaceReviewTask(round),
		output: evRoot + "/band-surface-review-r" + round + ".md",
		label: "band-surface review r" + round,
	}).then(function (r) {
		if (!r || r.ok !== true) return { ok: false, stage: "band-surface-review", round: round };
		const v = verdictOf(txt(r));
		if (v === "PASS") return { ok: true, round: round };
		if (round >= MAX_ROUNDS) return { ok: false, stage: "band-surface-fail", round: round, verdict: v };
		return safeRun("pb2-band-surface-repair-r" + round, {
			agent: "worker",
			cwd: repairDir,
			task: bandSurfaceRepairTask(round),
			output: evRoot + "/band-surface-repair-r" + round + ".md",
			label: "band-surface repair r" + round,
		}).then(function (w) {
			if (!w || w.ok !== true) return { ok: false, stage: "band-surface-repair", round: round };
			if (hasAbort(txt(w))) return { ok: false, stage: "band-surface-repair-abort", round: round };
			return repairMergeRun(
				"pb2-band-surface-merge-r" + round,
				"band-surface r" + round,
				"fix(surface band r" + round + "): 意图偏离修复",
				"band-surface-merge-r" + round + ".md"
			).then(function (m) {
				if (!(m && m.ok === true)) return { ok: false, stage: "band-surface-repair-merge", round: round };
				return bandSurfaceLoop(round + 1);
			});
		});
	});
}

// ---- 3) #30 验收 ⇄ 评审 ---------------------------------------------------------------
function ticket30Loop(round) {
	return safeRun("pb2-30-work-r" + round, {
		agent: "worker",
		cwd: acceptDir,
		task: work30Task(),
		output: evRoot + "/acceptance/30/worker.md",
		label: "work pi-bookmark#30",
	}).then(function (w) {
		if (!w || w.ok !== true) return { ok: false, stage: "30-work", round: round };
		if (hasAbort(txt(w))) return { ok: false, stage: "30-abort", round: round };
		return safeRun("pb2-30-review-r" + round, {
			agent: "reviewer",
			cwd: acceptDir,
			task: review30Task(round),
			output: evRoot + "/acceptance/30/review-r" + round + ".md",
			label: "review pi-bookmark#30 r" + round,
		}).then(function (r) {
			if (!r || r.ok !== true) return { ok: false, stage: "30-review", round: round };
			const v = verdictOf(txt(r));
			if (v === "PASS") return { ok: true, round: round };
			if (round >= MAX_ROUNDS) return { ok: false, stage: "30-review-fail", round: round, verdict: v };
			return ticket30Loop(round + 1);
		});
	});
}

// ---- 4) 整图审查 ⇄ 修复 ---------------------------------------------------------------
function mapLoop(round) {
	return safeRun("pb2-map-review-r" + round, {
		agent: "reviewer",
		cwd: repo,
		task: mapReviewTask(round),
		output: evRoot + "/map-review-r" + round + ".md",
		label: "map-review r" + round,
	}).then(function (r) {
		if (!r || r.ok !== true) return { ok: false, stage: "map-review", round: round };
		const v = verdictOf(txt(r));
		if (v === "PASS") return { ok: true, status: "DONE", verdict: "PASS", round: round };
		if (round >= MAX_ROUNDS) return { ok: false, status: "MAP_REVIEW_FAIL", verdict: v, round: round };
		return safeRun("pb2-map-repair-r" + round, {
			agent: "worker",
			cwd: repairDir,
			task: mapRepairTask(round),
			output: evRoot + "/map-repair-r" + round + ".md",
			label: "map-repair r" + round,
		}).then(function (w) {
			if (!w || w.ok !== true) return { ok: false, status: "MAP_REPAIR_FAILED", round: round };
			if (hasAbort(txt(w))) return { ok: false, status: "MAP_REPAIR_ABORT", round: round };
			return repairMergeRun(
				"pb2-map-merge-r" + round,
				"map r" + round,
				"fix(map r" + round + "): 整图意图偏离修复",
				"map-merge-r" + round + ".md"
			).then(function (m) {
				if (!(m && m.ok === true)) return { ok: false, status: "MAP_REPAIR_MERGE_FAILED", round: round };
				return mapLoop(round + 1);
			});
		});
	});
}

// ---- 主流程 ---------------------------------------------------------------------------
const trail = [];

const fix28 = await fix28Loop(1);
trail.push({ step: "fix28", ok: fix28.ok === true, round: fix28.round || 0, stage: fix28.stage || "" });
if (!fix28.ok) return { ok: false, status: "HALTED", runTag: runTag, trail: trail };

const merge28 = await mergeRun(
	"pb2-fix28-merge",
	28,
	"feat/pb-surface",
	"surface-2 注入面：pi-inject 接缝 + 6 块格式 + 触发算法",
	"surface/28/merge.md"
);
trail.push({ step: "merge28", ok: merge28.ok === true, reason: merge28.reason || "" });
if (!merge28.ok) return { ok: false, status: "HALTED", runTag: runTag, trail: trail };

const band = await bandSurfaceLoop(1);
trail.push({ step: "band-surface", ok: band.ok === true, round: band.round || 0, stage: band.stage || "" });
if (!band.ok) return { ok: false, status: "HALTED", runTag: runTag, trail: trail };

const t30 = await ticket30Loop(1);
trail.push({ step: "ticket30", ok: t30.ok === true, round: t30.round || 0, stage: t30.stage || "" });
if (!t30.ok) return { ok: false, status: "HALTED", runTag: runTag, trail: trail };

const merge30 = await mergeRun(
	"pb2-30-merge",
	30,
	"feat/pb-acceptance",
	"验收：冷启动接管测试（机械校验 + S 检验 M）+ 文档落盘",
	"acceptance/30/merge.md"
);
trail.push({ step: "merge30", ok: merge30.ok === true, reason: merge30.reason || "" });
if (!merge30.ok) return { ok: false, status: "HALTED", runTag: runTag, trail: trail };

const map = await mapLoop(1);
trail.push({ step: "map-review", ok: map.ok === true, round: map.round || 0, status: map.status || "" });

return {
	ok: map.ok === true,
	status: map.ok === true ? "DONE" : "HALTED",
	runTag: runTag,
	map: map,
	trail: trail,
};
