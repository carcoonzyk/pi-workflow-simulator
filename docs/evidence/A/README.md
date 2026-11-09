# 开工 A / A3 保真验收证据（pi-workflow-simulator#14）

本目录记录 A3（前置编排、双路差分、保真验收）的真实命令、原始输出、逐项差分对照与遗留边界。
基线提交：`a843d5d`（`main`）。本 Lane 的实现提交：`5b72f39`
（`feat(A3): real preflight, both-legs differential and fidelity evidence`，
引用 `pi-workflow-simulator#14`）。此后两轮返工：第 1 轮修复提交见 git 历史，第 2 轮
（评审 B1 / W-1 / W-3 / W-4）的改动与本目录重录的证据在同一个提交里，见 §5。

## 1. 门禁（原始输出见 `raw/`）

| 命令 | 退出码 | 结果 | 耗时 | 输出 |
| --- | --- | --- | --- | --- |
| `timeout 300 npm test` | 0 | tests 187 / pass 187 / fail 0 / cancelled 0 / skipped 0 | `duration_ms 1522.4`，`WALL=1.68s` | `raw/npm-test-green.log` |
| `timeout 300 npm run typecheck` | 0 | `tsc -p tsconfig.json && tsc -p tsconfig.strict.json` 均无输出 | `WALL=0.29s` | `raw/npm-typecheck-green.log` |

两份日志都是第 2 轮修复后**重录**的（旧日志对应 185 条，已随修复失效）。

A3 新增/覆盖的用例：`test/preflight/**` 20 条、`test/differential/**` 17 条，另加
`test/guards/tsconfig-strictness.test.ts` 的 strict/bound 普查与 `test/contracts/preflight-shape.test.ts`
的 `cwd` 失败类型契约用例。

## 2. 挂死事故与终止路径（宿主 2026-11-09 现场口述）

> **[申报口径勘误 · 第 2 轮评审 B1]** 上一版把 `raw/red-differential-hang.log` 当作本节的
> 「原始证据」，并点名 `test/differential/five-cases.test.ts` 用例 2。该文件实际只有一行：
> `✖ 1. runs.all keeps input order while both legs keep the real completion order (12.578776ms)`
> ——它记录的是**用例 1 在 12.58 ms 内失败**，既不是用例 2，也没有任何「挂死」或「10 分钟」的
> 事实（无 runner 汇总、无 exit 码、无堆栈）。因此该指针作废：本节降级为
> **[无原始产物，仅代码反推 + 机制复现]**，事故当时的用例编号与「挂 10 分钟」这个时长
> **未被任何原始日志证实**，不得作为可复核证据引用。
> 该 raw 文件原样保留（原始产物不改写、不删除，便于读者自行核对），文件名沿用旧名；
> 它的全部内容就是上面那一行。

- **可复核的代码落点**（在当前 HEAD 直接可读，与事故口述的行为一致）：
  - `test/differential/legs.ts:19` `referenceLeg`（默认自动结算，不需要 drive）与
    `test/differential/legs.ts:31` `gatedReferenceLeg`（按 key 的 gate，只有显式要求控制完成
    顺序的用例才用，且该用例的 `drive` 一定结算全部受控项）；
  - `test/differential/harness.ts:124-130` `runLeg` 的 `drive` 抛错分支**先 abort 再抛出**，
    不把一个还挂着的 `kernel.run()` 留给事件循环；
  - `test/differential/harness.ts:54-60` `until()` 是 10 秒墙钟预算（内核跑在 worker 线程，
    启动慢于若干宏任务，按 tick 计数会把健康运行误判成「永远等不到」）；
  - `test/differential/deadlock.test.ts:21` 把「永不 settle」本身做成用例：内核 watchdog
    （`timeoutMs`）必须结束真实挂死，`outcome = simulation-error`、`error.kind = timeout`、
    pending launch 依旧 pending（不被改写成成功或失败）。
- **机制复现（可重跑，非事故原始产物）**：对 `test/differential/harness.ts:107` 做一处原子变异
  （删掉「把 `timeoutMs` 交给内核」的那一行），同一份「无人拥有的 pending run」立刻让
  `node --test` 在单测超时后仍无法退出：`raw/mutation-M4-hang-reproduction.log` 记录
  `test timed out after 6000ms` 与 `Promise resolution is still pending but the event loop has
  already resolved`，`timeout 45` 在 45 s 处强行终止（退出码 124）。这是本节终止路径的
  **正向反证**：抽掉终止路径，挂死是可复现的事实；保留它，套件按 §1 的 `WALL` 自行退出。
  变异与原子还原见 `mutations.md` M4（还原后 `sha256` 与原件一致）。
- **兜底而非修复**：`package.json` 的 test 脚本带 `--test-timeout=120000`。
  它只把「再次出现无人拥有的 promise」变成 120 秒后的一次响亮失败，不能替代上面 1–3 条。

## 3. 逐项交付

| # | 工单要求 | 落点 | 证据 |
| --- | --- | --- | --- |
| 1 | `buildPreflight` 真实实现（场景装载 → target 摘要 → args 归一 → agent catalog → validate → 来源锁定） | `src/preflight/build-preflight.ts`、`scenario-module.ts`、`target.ts`、`static-validation.ts`、`compatibility.ts` | `test/preflight/build-preflight.test.ts`（ok 装配 + 归一 + 失败分支） |
| 2 | 7 类失败分支全部 `status:"failed"` + `errors[].kind` 点名，且不进入模拟 | 同上 | `cwd` / `scenario` / `target` / `args` / `agent` / `validation`（budget）/ `source`；`assertPreflightOk` 是唯一入口，失败即抛 |
| 3 | UNSUPPORTED 防假绿端到端 | `src/kernel/capabilities.ts`（A1）+ `test/preflight/unsupported-end-to-end.test.ts` | 脚本 `try { await runs.host(...) } catch {}` 后仍 `unsupported`，`{feature, operation, reason}` 三字段保留；同管线干净脚本 `completed` 作非空对照 |
| 4 | 双路差分（同一 `runWorkflowScript`） | `test/differential/**` | `differential.md`（6 用例逐项对照） |
| 5 | 本目录 | `docs/evidence/A/**` | 本文件 + `differential.md` + `unsupported.md` + `mutations.md` + `raw/` |
| 6 | TDD 先红后绿 + 原子变异反证 | `raw/red-*.log`、`mutations.md` | 红：`buildPreflight is owned by …` 14/14；绿：187/187 |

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
  排除谓词是**路径段相等**（`vendor` + `pi-subagents` 两段），不是子串（第 2 轮评审 W-4）：
  `src/xvendor/pi-subagents-notes/` 这类只“看起来像”的目录仍在域内被抓，有专门断言。
- **D4 缺席反证**：`mutations.md` 的 M2 —— 只删掉 `loadSource` 里对 `lockCompatibilitySource` 的消费调用，
  「a compatibility source that is not the vendored baseline fails with the source kind」与
  「every independent defect is reported in one failed preflight」立刻红在点名断言上；原子还原后 sha256 与原件一致。

跨边界点标注：`T` — `CompatibilitySource` / `PreflightResult` 均为契约类型，无裸字符串进报告；
`E` — 唯一入口 `buildPreflight`（经 `assertPreflightOk` 才能进内核）；`G` — 0 个未闭合点。

## 5. 第 2 轮评审修复（B1 / W-1 / W-3 / W-4）

| 评审项 | 处置 | 落点与可复核证据 |
| --- | --- | --- |
| **B1**（阻断）`raw/red-differential-hang.log` 与它声称的事故不符 | §2 降级为 **[无原始产物，仅代码反推 + 机制复现]**：作废该指针、显式声明「用例编号与 10 分钟时长未被原始日志证实」；raw 文件原样保留不改写；另录一份**可重跑**的机制复现 `raw/mutation-M4-hang-reproduction.log`（`mutations.md` M4） | `README.md` §2；`cat -A docs/evidence/A/raw/red-differential-hang.log`（单行，即勘误里引用的一行） |
| **W-1** strict 覆盖声明大于实际 include | 不再缩小声明，而是把**声明做成真的**：`tsconfig.strict.json` 补入 6 个 kernel-free authored 模块（`src/agents/{digest,frontmatter,ordering,spawn-budget}.ts`、`src/kernel/{capabilities,trace}.ts`），全部通过 `exactOptionalPropertyTypes`；文档改述为「import 图（含 type-only 边）不触达 vendored 字节的每个 authored `src` 模块」，并由普查双向强制 | `tsconfig.strict.json`；`test/guards/tsconfig-strictness.test.ts`（含「type-only 边算边、注释不算边」的扫描器自证）；`docs/vendor-manifest.md` |
| **W-3** 差分缺 timeout 腿 | 新增第 6 例：两腿同一 `timeoutMs`，table 侧 `completion:"pending"`，双方都必须收敛到 `simulation-error` / `error.kind=timeout` / pending 仍 pending | `test/differential/timeout-case.test.ts`；`test/differential/harness.ts`（`DifferentialCase.timeoutMs`）；`differential.md` 第 6 行 |
| **W-4** census 域排除用子串 | 改为路径段相等，并加「像 vendored 但不在 vendored 下」的域内正样本（`src/xvendor/pi-subagents-notes/`） | `test/preflight/compatibility-lock.test.ts` |
| W-2（存量债务，已挂账 #14 R1） | 本票内不动：A3 不写报告，失败态 identity 可空与契约校验的收口属于 B2 落盘前的前置；继续挂账 | 见 `#14` R1 W-2 评论 |
| W-5（票面 37 位 commit 残留） | 代码与 `docs/vendor-manifest.md:20-24` 已是 40 位并显式纠正；已在 `#9` 留勘误评论 | `#9` 评论 |
