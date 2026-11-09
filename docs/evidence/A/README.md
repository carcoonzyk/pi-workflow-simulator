# 开工 A / A3 保真验收证据（pi-workflow-simulator#14）

本目录记录 A3（前置编排、双路差分、保真验收）的真实命令、原始输出、逐项差分对照与遗留边界。
基线提交：`a843d5d`（`main`）。本 Lane 的实现提交：`5b72f39`
（`feat(A3): real preflight, both-legs differential and fidelity evidence`，
引用 `pi-workflow-simulator#14`）。本文件所在的 `docs(evidence)` 提交只固化该 SHA。

## 1. 门禁（原始输出见 `raw/`）

| 命令 | 退出码 | 结果 | 耗时 | 输出 |
| --- | --- | --- | --- | --- |
| `timeout 300 npm test` | 0 | tests 185 / pass 185 / fail 0 / cancelled 0 / skipped 0 | `duration_ms 1145.0`，`WALL=1.30s` | `raw/npm-test-green.log` |
| `timeout 300 npm run typecheck` | 0 | `tsc -p tsconfig.json && tsc -p tsconfig.strict.json` 均无输出 | `WALL=0.28s` | `raw/npm-typecheck-green.log` |

A3 新增/覆盖的用例：`test/preflight/**` 20 条、`test/differential/**` 16 条，另加
`test/guards/tsconfig-strictness.test.ts` 的 strict/bound 普查与 `test/contracts/preflight-shape.test.ts`
的 `cwd` 失败类型契约用例。

## 2. 挂死根因与终止路径（宿主 2026-11-09 观测到 `npm test` 挂 10 分钟）

- **点名**：`test/differential/five-cases.test.ts` 用例 2「runs.run failure boundary」。
  参考腿当时由 `referenceLeg` 构造，它对**每个** launch 都 `await` 一把按 key 的 gate
  （为用例 1 的乱序控制而写）；用例 2 没有 `drive`，没有任何人 resolve 这把 gate，
  于是 `runs.run("a")` 永远 pending、`kernel.run()` 永不 settle，而 `node --test`
  默认没有单测超时 ⇒ 整个进程挂死。原始证据：`raw/red-differential-hang.log`。
- **修复（终止路径优先）**：
  1. `test/differential/legs.ts` 拆成 `referenceLeg`（默认自动结算，不需要 drive）与
     `gatedReferenceLeg`（只在用例显式要控制完成顺序时使用，且该用例的 drive 一定结算全部受控项）；
  2. `test/differential/harness.ts` 的 `runLeg` 在 drive 抛错时**先 abort 再抛出**，
     不允许把一个还挂着的 `kernel.run()` 留给事件循环；
  3. `until()` 改成 10 秒墙钟预算（原来按 tick 计数：内核跑在 worker 线程，启动慢于若干个宏任务，
     健康运行也会被误判成「永远等不到」）；
  4. `test/differential/deadlock.test.ts` 把「永不 settle」本身做成用例：内核 watchdog
     （`timeoutMs`）必须结束真实挂死，`outcome = simulation-error`、`error.kind = timeout`、
     pending launch 依旧 pending（不被改写成成功或失败）。
- **兜底而非修复**：`package.json` 的 test 脚本追加 `--test-timeout=120000`。
  它只把「再次出现无人拥有的 promise」变成 120 秒后的一次响亮失败，不能替代上面 1–3 条；
  现在是 1.30s 自行退出。

## 3. 逐项交付

| # | 工单要求 | 落点 | 证据 |
| --- | --- | --- | --- |
| 1 | `buildPreflight` 真实实现（场景装载 → target 摘要 → args 归一 → agent catalog → validate → 来源锁定） | `src/preflight/build-preflight.ts`、`scenario-module.ts`、`target.ts`、`static-validation.ts`、`compatibility.ts` | `test/preflight/build-preflight.test.ts`（ok 装配 + 归一 + 失败分支） |
| 2 | 7 类失败分支全部 `status:"failed"` + `errors[].kind` 点名，且不进入模拟 | 同上 | `cwd` / `scenario` / `target` / `args` / `agent` / `validation`（budget）/ `source`；`assertPreflightOk` 是唯一入口，失败即抛 |
| 3 | UNSUPPORTED 防假绿端到端 | `src/kernel/capabilities.ts`（A1）+ `test/preflight/unsupported-end-to-end.test.ts` | 脚本 `try { await runs.host(...) } catch {}` 后仍 `unsupported`，`{feature, operation, reason}` 三字段保留；同管线干净脚本 `completed` 作非空对照 |
| 4 | 双路差分（同一 `runWorkflowScript`） | `test/differential/**` | `differential.md`（5 用例逐项对照） |
| 5 | 本目录 | `docs/evidence/A/**` | 本文件 + `differential.md` + `unsupported.md` + `mutations.md` + `raw/` |
| 6 | TDD 先红后绿 + 原子变异反证 | `raw/red-*.log`、`mutations.md` | 红：`buildPreflight is owned by …` 14/14；绿：185/185 |

## 4. WCN 四件套（本票命中：新增唯一事实源 + 接线）

- **D1 事实源**：`src/vendor/manifest.ts:39` `VENDOR_SOURCE_IDENTITY`（project/version/commit/license）。
  唯一来源理由：per-file manifest 条目只描述单个文件的字节与上游路径，语法里没有版本字段；
  把 identity 放进条目会让两个文件可以声称不同基线，而「这次跑的是哪个基线」是**整棵树**的事实。
  `src/preflight/compatibility.ts:37` 只做投影，不重述常量。
- **D2 census**：`test/preflight/compatibility-lock.test.ts`「exactly the recorded authored locations spell the commit」。
  以真实文件扫描枚举 `src/**`（排除 verbatim 树）中拼出基线 commit 的位置，双向对账：
  消费者 3 / 已接线 3 / 缺口 0 —— `src/vendor/manifest.ts`（事实源）、
  `src/agents/spawn-budget.ts`（A2 预算来源散文）、`src/agents/frontmatter.ts`（A2 文档注释），
  后两者带「为何允许」逐条挂账；`src/preflight/compatibility.ts` 必须**不含**字面量。
- **D3 域证明**：同文件「the census domain is authored src, proven with a synthetic tree」——
  合成树里 `src/**` 的副本被抓，`src/vendor/pi-subagents/**`（上游字节）、`test/**`、`docs/**` 为域外反证。
- **D4 缺席反证**：`mutations.md` 的 M2 —— 只删掉 `loadSource` 里对 `lockCompatibilitySource` 的消费调用，
  「a compatibility source that is not the vendored baseline fails with the source kind」与
  「every independent defect is reported in one failed preflight」立刻红在点名断言上；原子还原后 sha256 与原件一致。

跨边界点标注：`T` — `CompatibilitySource` / `PreflightResult` 均为契约类型，无裸字符串进报告；
`E` — 唯一入口 `buildPreflight`（经 `assertPreflightOk` 才能进内核）；`G` — 0 个未闭合点。
