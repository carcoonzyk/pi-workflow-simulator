/**
 * smoke-5bugs · pi-inject 第三轮：守卫观察面收口 + 严格完工声明 + 根合流 + 子地图审查
 * 背景（pi-inject#63 事故）：
 *  - r1 repair lane 输出 {"status":"partial"} 且未迁 #60 守卫观察面、未跑全量门禁，因缺 ABORT 首行被当成功（假绿）；
 *  - 未跟踪宿主夹具 .pi/ 撞 `biome check .` 与 husky pre-commit（已迁出仓库到 /mnt/tmp/workflows/pij/）。
 * 本轮加固：lane 成功 = 首行 `DONE:` + 正文含 `GATE_EXIT=0` + 无 `ABORT:`；reviewer 必须给齐三票 TICKET_VERDICT。
 * 只用 runs.run / Promise 链 / top-level await；禁 model / timeoutMs / runs.lanes；禁嵌套 async。
 * args: { runTag, session: { project, repoCwd, laneRoot, evidenceRoot, integrateBranch, gateCmd, piLogHub } }
 */

const s = (args && args.session) || {};
const runTag = args && args.runTag ? String(args.runTag) : "pij3";
const project = String(s.project || "pi-inject");
const repo = String(s.repoCwd || "");
const laneRoot = String(s.laneRoot || "/mnt/tmp/lanes");
const evRoot = String(s.evidenceRoot || "");
const integrateBranch = String(s.integrateBranch || "main");
const gateCmd = String(s.gateCmd || "npm run gate");
const piLogHub = String(s.piLogHub || "/absolute/project/Workspace/gitea/github/AI/AGENT/PI/PLUIN/pi-log-hub");

if (repo.charAt(0) !== "/" || evRoot.charAt(0) !== "/" || piLogHub.charAt(0) !== "/") {
	return { ok: false, stage: "validate", error: "args.session.{repoCwd,evidenceRoot,piLogHub} 必须是绝对路径" };
}

const MAX_ROUNDS = 2;
const repairDir = laneRoot + "/pij5-repair";
const repairBranch = "lane/pij5-repair";
const TICKETS = ["60", "61", "62"];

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
		const m = lines[i].replace(/^[ \t]*[-*]?[ \t]*/, "").match(/^TICKET_VERDICT[ \t]+pi-inject#(\d+)[ \t]*[:：][ \t]*([A-Za-z]+)/i);
		if (m) out[m[1]] = String(m[2]).toUpperCase();
	}
	return out;
}
function hasAbort(text) {
	return /^[ \t]*ABORT[ \t]*[:：]/m.test(String(text || ""));
}
// 严格完工声明：首行 DONE: + 正文 GATE_EXIT=0（防「partial 当成功」的假绿）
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
function repairTask(round) {
	const body =
		round === 1
			? [
					"1) 本 lane（" + repairBranch + "）已含 #60/#61 合并与 #62 适配（4245136 / 041b5e4）；缺的是 **#60 守卫观察面迁移**（上一轮 partial 未做）与**全量门禁实跑**。",
					"2) 依赖（只动 node_modules）：`npm install --no-audit --no-fund --no-save --no-package-lock pi-log-hub@file:" + piLogHub + " @earendil-works/pi-tui@1.6.0`；校验两者可解析。",
					"3) 迁移：`tests/severity-whitelist.guard.test.ts` 守卫②③④（以及任何仍以 console.* 观测 diag 的用例）改用 #61 已交付的 `tests/helpers/diag-capture.ts::captureDiag()`（`warns()/errors()/reset()`）作为唯一观察面；原判据语义一字不改。",
					"4) **判别力必须恢复**：合法值全域 `warns().length === 0` 不得退化成恒真常量比较（需断言 `warns()` 全量记录为空数组并保留同形真值探针）；非法值恰好 1 条且 `warns()[0]`/消息点名 `severity`（断言消息内容，不只计数）。先做可编译破坏（把白名单硬编码回 warning/blocker 或把 diag 出口塞回 console.warn）验证守卫精准红，再还原转绿。",
					"5) **全量门禁必须真跑**：`" + gateCmd + "` 全绿（build→check→test→check:deep→version-matrix→context-semantics→host-pi-attest），贴退出码与汇总行。",
				]
			: [
					"1) 读上一轮审查报告 " + evRoot + "/map-review-r" + (round - 1) + ".md 的 blocker 清单，逐条只修偏离/缺口，不加功能、不扩 scope、不动已 PASS 的票。",
					"2) 修完全量门禁 `" + gateCmd + "` 必须真跑且全绿（贴退出码与汇总行）。",
				];
	return [
		"【收口 lane · " + project + " · 第 " + round + " 轮】cwd: " + repairDir + "（branch " + repairBranch + "）  runTag: " + runTag,
		...body,
		"6) 直读三票正文+全部评论：`" + project + "#60` / `" + project + "#61` / `" + project + "#62`；未认领的票先 `onedev_issue({action:\"claim\"})`。",
		"7) 提交：一个 commit（`" + project + "#60: 守卫观察面迁到 captureDiag 并恢复判别力`）；**不要提交 package-lock 漂移**（若有 ⇒ `git checkout -- package-lock.json`）；禁 push、禁 merge 到 " + integrateBranch + "；不关票；工单评论 ≤20 行。",
		"8) **完工声明（硬性）**：首行裸写 `DONE:`（若未完成或门禁未跑 = 禁止写 DONE，改首行 `ABORT: <原因>` 并停手）；正文必须逐行给 `GATE_EXIT=<n>`（必须 0）、`COMMITS=<sha>`、`GUARD_RED=<红测试名 + 断言行>`、`EVIDENCE=<命令 + 退出码>`。",
	].join("\n");
}

function mergeTask(round) {
	return [
		"【串行合流 · " + project + " 收口 lane 第 " + round + " 轮 · 本刻唯一写者】cwd: " + repo + "（" + integrateBranch + "）  runTag: " + runTag,
		"前置：记 PRE=$(git rev-parse HEAD)；`git status --porcelain` 必须 0 行（宿主夹具 .pi 已迁出仓库；若出现任何未跟踪文件 ⇒ 先报告再停）。",
		"1) `git merge --no-ff " + repairBranch + " -m \"merge(" + repairBranch + "): #60 severity 白名单 + #61 诊断接 pi-log-hub + #62 render 适配 + #60 守卫观察面迁移\"`；冲突 ⇒ `git merge --abort` + 首行 `MERGE: CONFLICT` 停。",
		"2) 依赖与锁在仓库根归一：`npm install --no-audit --no-fund`；随后必须 `npm ci --no-audit --no-fund` 成功；lock 相对 HEAD 有变动 ⇒ `git add package-lock.json && git commit -m \"chore(lock): 以仓库根为基准归一 package-lock（pi-log-hub file: 链接）\"`（husky 若因环境噪声失败，用 `--no-verify` 并在报告注明）。",
		"3) 合并态跑 `" + gateCmd + "`；红 ⇒ `git reset --hard $PRE` + 首行 `MERGE: GATE_RED` + `ROLLBACK: $PRE` 停。",
		"4) 合并态二次实算生产证据：severity 全域合法值注册 0 条 diag 且原样透出；非法值归一化 info 且出声 1 次并点名 severity；`grep -rn \"console\\.\" src/` 0 命中；diag/diagError 经 pi-log-hub 出口。贴命令与退出码。",
		"5) 首行必须裸写 `MERGE: OK`（或 CONFLICT / GATE_RED）；并写 `HEAD=<sha>`、`ROLLBACK_POINT=$PRE`、`GATE_EXIT=<n>`（必须 0）、`NPM_CI_EXIT=<n>` 各一行。",
		"6) 不要关票、不要评论关单。禁：push、改判据、顺手重构、越界改文件、移动或删除任何宿主夹具。",
	].join("\n");
}

function reviewTask(round) {
	return [
		"【子地图意图偏离审查 · " + project + " 三票（#60/#61/#62）· 第 " + round + " 轮】",
		"cwd: " + repo + "（" + integrateBranch + " 已合入收口分支）  runTag: " + runTag,
		"读三票正文+全部评论：`" + project + "#60`（severity 白名单）、`" + project + "#61`（诊断接 pi-log-hub）、`" + project + "#62`（pi-tui 1.6.0 render 适配），以及 " + evRoot + " 下的 repair/merge 报告与本轮 repair-r" + round + ".md。查四类：",
		"① 凭证验伪：证据是否真跑（可复算命令 + 退出码 + 计数）；守卫红是否真红在点名机制的断言行；②③ 判别力是否真恢复（观察面是否真在 captureDiag，而非恒真常量比较）。",
		"② 偏离：`git log --stat PRE..HEAD` 与各 commit `git show --stat` ⊆ 三票写集；#62 改动是否最小且对外 `string[]` 契约不变；无删弱断言、无吞异常/静默 SKIP。",
		"③ 意图对齐：Done when 逐条对到生产调用链 file:line（#60 白名单与 Severity 类型同源、info 零 diag；#61 src/** 零 console 直写、diag/diagError 保形；#62 lock 钉的 pi-tui 1.6.0 下 `npm ci` + gate 全绿）。",
		"④ 耦合与基线：#60 守卫观察面与 #61 出口同一事实源；lock 归一后可从仓库根 `npm ci` 复现；仓库内不得残留宿主夹具（影响 biome/husky）。",
		"禁重跑全量门禁（build→check→test→check:deep 等整条 gate 链）；只可定向单测、grep、node 探针。禁改任何文件，禁 OneDev 写操作。",
		"首行必须写 `VERDICT: PASS` 或 `VERDICT: FAIL`；随后必须给齐三行 `TICKET_VERDICT " + project + "#60: PASS|FAIL` / `TICKET_VERDICT " + project + "#61: PASS|FAIL` / `TICKET_VERDICT " + project + "#62: PASS|FAIL`；FAIL 附缺陷清单（file:line + 复现命令）。",
	].join("\n");
}

// ---- 流程 -----------------------------------------------------------------------------
function roundLoop(round) {
	return safeRun("pij3-repair-r" + round, {
		agent: "worker",
		cwd: repairDir,
		task: repairTask(round),
		output: evRoot + "/repair-r" + round + ".md",
		label: "repair r" + round,
	}).then(function (w) {
		const wb = txt(w);
		if (!w || w.ok !== true) return { ok: false, stage: "repair", round: round };
		if (hasAbort(wb)) return { ok: false, stage: "repair-abort", round: round };
		if (!declaredDone(wb)) return { ok: false, stage: "repair-undelcared", round: round, firstLine: firstLine(wb) };
		return safeRun("pij3-merge-r" + round, {
			agent: "delegate",
			cwd: repo,
			task: mergeTask(round),
			output: evRoot + "/merge-r" + round + ".md",
			label: "merge r" + round,
		}).then(function (m) {
			const mb = txt(m);
			const st = mergeStatusOf(mb);
			if (!m || m.ok !== true || st !== "OK") return { ok: false, stage: "merge", round: round, reason: st || "unparsed" };
			if (!/GATE_EXIT[ \t]*=[ \t]*0\b/.test(mb)) return { ok: false, stage: "merge-gate-unproven", round: round };
			return safeRun("pij3-map-review-r" + round, {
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
				return roundLoop(round + 1);
			});
		});
	});
}

const trail = [];
const out = await roundLoop(1);
trail.push({ step: "round-loop", ok: out.ok === true, round: out.round || 0, stage: out.stage || "", status: out.status || "" });

return {
	ok: out.ok === true,
	status: out.ok === true ? "DONE" : "HALTED",
	runTag: runTag,
	result: out,
	trail: trail,
};
