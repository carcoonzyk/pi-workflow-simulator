/**
 * smoke-5bugs · pi-inject 吸收修复 + 重合流 + 子地图意图审查载体
 * 背景：首轮合流 GATE_RED —— 红①(基线) `src/ui/entry-renderer.ts:255` 未适配 pi-tui 1.6.0 的 readonly string[]（已立 pi-inject#62）；
 *       红②(跨票碰撞) #60 守卫以 console.warn 观察 diag，而 #61 已废 console 出口 ⇒ 观察面失配、②③ 判别力被掏空。
 * 形状：单 lane 吸收修复（把 lane/pij5-60 + lane/pij5-61 并入 lane/pij5-repair 后修两处红）→ 仓库根唯一写者合流 + npm ci + 全量门禁
 *       → fresh reviewer 子地图意图偏离审查（三票：#60/#61/#62）⇄ 有界修复轮（复用同一 repair worktree）。
 * 只用 runs.run / Promise 链 / top-level await；禁 model / timeoutMs / runs.lanes；禁嵌套 async。
 * args: { runTag, session: { project, repoCwd, laneRoot, evidenceRoot, integrateBranch, gateCmd, piLogHub } }
 */

const s = (args && args.session) || {};
const runTag = args && args.runTag ? String(args.runTag) : "pijr";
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
function repairTask(round) {
	const absorb =
		round === 1
			? [
					"1) 吸收两条 lane 到本 lane：依次 `git merge --no-edit lane/pij5-60`、`git merge --no-edit lane/pij5-61`（冲突 ⇒ `git merge --abort` + 首行 `ABORT:` 停手）。",
					"2) 依赖（只动 node_modules，零被跟踪文件）：`npm install --no-audit --no-fund --no-save --no-package-lock pi-log-hub@file:" + piLogHub + " @earendil-works/pi-tui@1.6.0`；校验 `@earendil-works/pi-tui` = 1.6.0、`pi-log-hub` 可解析。",
					"3) 修红①（pi-inject#62，先 `onedev_issue({action:\"claim\", ref:\"pi-inject#62\"})`）：`src/ui/entry-renderer.ts:254-255` 适配 pi-tui 1.6.0 的 `readonly string[]`（最小改动，保持对外 `string[]` 契约，例如 `return [...this._mouseRegion.render(width)]`）；证据 = 1.6.0 下 `npx tsc --noEmit -p tsconfig.json` exit 0。",
					"4) 修红②（#60 守卫观察面）：把 `tests/severity-whitelist.guard.test.ts` 的 ②③④ 观察面从 `console.warn` mock 换到 #61 已交付的 `tests/helpers/diag-capture.ts::captureDiag()`（形参与 `LogClient.warn/error` 逐字相同）；判据语义一字不改，但必须恢复判别力：合法值全域 `warns().length === 0`，非法值恰好 1 条且 `warns()[0]` 点名 `severity`（不得写成恒真常量比较）；先做可编译破坏验证守卫真红，再还原转绿。",
				]
			: [
					"1) 读上一轮审查报告 " + evRoot + "/map-review-r" + (round - 1) + ".md 的 blocker 清单，逐条只修偏离/缺口，不加功能、不扩 scope、不动已 PASS 的票。",
				];
	return [
		"【吸收修复 lane · " + project + " · 第 " + round + " 轮】cwd: " + repairDir + "（branch " + repairBranch + "）  runTag: " + runTag,
		...absorb,
		"5) 直读三票正文+全部评论：`pi-inject#60`（severity 白名单）、`pi-inject#61`（诊断接 pi-log-hub）、`pi-inject#62`（pi-tui 1.6.0 与 render 签名）；`pi-inject#60`/`#62` 若未认领先 `onedev_issue({action:\"claim\"})`。",
		"6) 提交纪律：**两个 commit**，归属分明 —— `" + project + "#62: <一句话>`（02 修复面）、`" + project + "#60: 守卫观察面迁到 captureDiag（与 #61 出口对齐）`；**不要提交 worktree 生成的 package-lock 漂移**（若 `git status` 显示 lock 变动 ⇒ `git checkout -- package-lock.json` 后再查）；`package.json` 的 pi-log-hub devDep 规格保持 `file:" + piLogHub + "` 不变。",
		"7) 全量门禁：`" + gateCmd + "` 全绿（build→check→test→check:deep→version-matrix→context-semantics→host-pi-attest），贴退出码与汇总行。",
		"8) 留痕：`onedev_comment({action:\"add\", ref:\"pi-inject#60\"})` 与 `pi-inject#62` 各一条 ≤20 行事实骨架（含门禁退出码/用例计数/file:line/commit）；**不要关票**。禁 push、禁 merge 到 " + integrateBranch + "。",
		"9) 正文首行裸写 `DONE:`（或 `ABORT:`）；并逐行给 `GATE_EXIT=` / `COMMITS=` / `GUARD_RED=` / `EVIDENCE=`（命令 + 退出码）。",
	].join("\n");
}

function mergeTask(round) {
	const label = round === 1 ? "吸收修复 lane" : "修复 lane 第 " + round + " 轮";
	return [
		"【串行合流 · " + label + " · " + project + " · 本刻唯一写者】cwd: " + repo + "（" + integrateBranch + "）  runTag: " + runTag,
		"前置：记 PRE=$(git rev-parse HEAD)；`git status --porcelain` 除既有的未跟踪 `.pi/`（宿主夹具，**保持原样、不要移动或删除**）外必须 0 行。",
		"1) `git merge --no-ff " + repairBranch + " -m \"merge(" + repairBranch + "): #60 severity 白名单 + #61 诊断接 pi-log-hub + #62 render 签名适配 + #60 守卫观察面迁移\"`；冲突 ⇒ `git merge --abort` + 首行 `MERGE: CONFLICT` 停。",
		"2) 依赖与锁在**仓库根**归一：`npm install --no-audit --no-fund`，随后必须 `npm ci --no-audit --no-fund` 成功（exit 0，证明 lock 与 package.json 同步、可干净重装）；lock 若相对 HEAD 有变动 ⇒ `git add -A package-lock.json && git commit -m \"chore(lock): 以仓库根为基准归一 package-lock（pi-log-hub file: 链接）\"`。",
		"3) 合并态跑 `" + gateCmd + "`；红 ⇒ `git reset --hard $PRE` + 首行 `MERGE: GATE_RED` + `ROLLBACK: $PRE` 停（未跟踪 `.pi/` 不可丢）。",
		"4) 生产路径证据在合并态二次实算：`severity` 全域合法值注册 0 条 diag；非法值归一化 info 且出声 1 次并点名 severity；`diag/diagError` 经 pi-log-hub 出口且 `grep -rn \"console\\.\" src/` 0 命中；贴命令与退出码。",
		"5) 首行必须裸写 `MERGE: OK`（或 CONFLICT / GATE_RED）；并写 `HEAD=<sha>`、`ROLLBACK_POINT=$PRE`、`GATE_EXIT=<n>`、`NPM_CI_EXIT=<n>` 各一行。",
		"6) 不要关票、不要评论关单（关单由评审 PASS 后宿主执行）。禁：push、改判据、顺手重构、越界改文件。",
	].join("\n");
}

function reviewTask(round) {
	return [
		"【子地图意图偏离审查 · " + project + " 三票（#60/#61/#62）· 第 " + round + " 轮】",
		"cwd: " + repo + "（" + integrateBranch + " 已合入吸收修复分支）  runTag: " + runTag,
		"读三票正文+全部评论：`" + project + "#60`（severity 白名单）、`" + project + "#61`（诊断接 pi-log-hub）、`" + project + "#62`（pi-tui 1.6.0 与 render 签名），以及 " + evRoot + "/t60、t61 的 context.md/evidence 与本轮 repair-r" + round + ".md。查四类：",
		"① 凭证验伪：证据是否真跑（可复算的命令 + 退出码 + 输出）；守卫红是否真红在点名机制的断言行；②③ 判别力是否真恢复（合法值 `warns().length===0` 这类断言若退化成恒真常量比较即算掏空）。",
		"② 偏离：`git log --stat PRE..HEAD` 与各 commit `git show --stat` ⊆ 三票写集；#62 的 `src/ui/entry-renderer.ts` 改动是否最小且保持对外 `string[]` 契约；无删弱断言、无吞异常/静默 SKIP。",
		"③ 意图对齐：Done when 逐条对到生产调用链 file:line（#60 白名单与 Severity 类型同源且 info 零 diag；#61 src/** 零 console 直写、diag/diagError 保形；#62 lock 钉的 pi-tui 1.6.0 下 `npm ci` + gate 全绿）。",
		"④ 耦合：#60 守卫观察面是否真迁到 captureDiag 且与 #61 出口同一事实源；pi-log-hub 接线与 pi-cache-keeper/src/log-channel.ts 范式是否同构；lock 归一后是否可从仓库根 `npm ci` 复现。",
		"禁重跑全量门禁（build→check→test→check:deep 等整条 gate 链）；只可定向单测、grep、node 探针。禁改任何文件，禁 OneDev 写操作。",
		"首行必须写 `VERDICT: PASS` 或 `VERDICT: FAIL`；随后逐票 `TICKET_VERDICT " + project + "#60|#61|#62: PASS|FAIL`；FAIL 附缺陷清单（file:line + 复现命令）。",
	].join("\n");
}

// ---- 流程 -----------------------------------------------------------------------------
function repairLoop(round) {
	return safeRun("pijr-repair-r" + round, {
		agent: "worker",
		cwd: repairDir,
		task: repairTask(round),
		output: evRoot + "/repair-r" + round + ".md",
		label: "repair r" + round,
	}).then(function (w) {
		if (!w || w.ok !== true) return { ok: false, stage: "repair", round: round };
		if (hasAbort(txt(w))) return { ok: false, stage: "repair-abort", round: round };
		return safeRun("pijr-merge-r" + round, {
			agent: "delegate",
			cwd: repo,
			task: mergeTask(round),
			output: evRoot + "/merge-r" + round + ".md",
			label: "merge r" + round,
		}).then(function (m) {
			const st = mergeStatusOf(txt(m));
			if (!m || m.ok !== true || st !== "OK") return { ok: false, stage: "merge", round: round, reason: st || "unparsed" };
			return safeRun("pijr-map-review-r" + round, {
				agent: "reviewer",
				cwd: repo,
				task: reviewTask(round),
				output: evRoot + "/map-review-r" + round + ".md",
				label: "map-review r" + round,
			}).then(function (r) {
				const body = txt(r);
				const v = verdictOf(body);
				const per = ticketVerdicts(body);
				if (!r || r.ok !== true) return { ok: false, stage: "map-review", round: round, per: per };
				if (v === "PASS") return { ok: true, status: "DONE", verdict: "PASS", round: round, per: per, outputReference: r.outputReference || "" };
				if (round >= MAX_ROUNDS) return { ok: false, status: "MAP_REVIEW_FAIL", verdict: v, round: round, per: per };
				return repairLoop(round + 1);
			});
		});
	});
}

const trail = [];
const out = await repairLoop(1);
trail.push({ step: "repair-loop", ok: out.ok === true, round: out.round || 0, stage: out.stage || "", status: out.status || "" });

return {
	ok: out.ok === true,
	status: out.ok === true ? "DONE" : "HALTED",
	runTag: runTag,
	result: out,
	trail: trail,
};
