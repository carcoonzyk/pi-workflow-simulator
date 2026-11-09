# 原子变异反证（pi-workflow-simulator#14 第 6 项 / WCN D4）

每次变异都：备份原件到 `/mnt/tmp/a3-mutations/`、只改一处、只跑被点名的测试、然后把原件原子拷回并用 `sha256sum -c` 校验一致。
原始输出见 `raw/mutation-*.log`。

## M1 — watchdog 分类（`src/kernel/simulation-kernel.ts:274`）

- 变异：删掉 `if (error.errorKind === "timeout") return "simulation-error";` 一行。
- 靶点：`test/differential/deadlock.test.ts`「a pending launch the scenario never settles is ended by the watchdog, not by the fixture」。
- 精准红：`AssertionError: a watchdog trigger is the runner's own fault` → actual `rejected` / expected `simulation-error`（第 30 行，正是点名该机制的断言行）。
- 还原：`sha256sum -c` → `src/kernel/simulation-kernel.ts: 成功`，同文件测试回到 3/3 绿。

## M2 — 兼容来源锁的消费调用（`src/preflight/build-preflight.ts:167` `loadSource`）

- 变异：把 `lockCompatibilitySource(...)` 的调用整段删掉，直接 `return { value: COMPATIBILITY_SOURCE }`（事实源与锁都还在，只断一处接线）。
- 靶点：`test/preflight/build-preflight.test.ts`。
- 精准红：2 条 —— 「a compatibility source that is not the vendored baseline fails with the source kind」（actual `ok` / expected `failed`）与
  「every independent defect is reported in one failed preflight, not one per run」（actual `[args]` / expected `[args, source]`）；其余 12 条仍绿，说明靶点唯一。
- 还原：`sha256sum -c` → `src/preflight/build-preflight.ts: 成功`，14/14 绿。

## M3 — preflight 拒绝闸（`src/preflight/build-preflight.ts:77` `assertPreflightOk`）

- 变异：把「失败就抛 `PreflightRefusedError`」改成永远 `return result`。
- 靶点：`test/preflight/unsupported-end-to-end.test.ts`「a failed preflight cannot be carried into a simulation」。
- 精准红：`AssertionError: Missing expected exception`；同文件另一条 UNSUPPORTED 端到端用例仍绿（它不依赖该闸）。
- 还原：`sha256sum -c` 通过，2/2 绿。

## M4 — 终止路径本身（`test/differential/harness.ts:107`）

- 变异：删掉把内核 watchdog 预算交给内核的那一行
  `...(testCase.timeoutMs === undefined ? {} : { timeoutMs: testCase.timeoutMs }),`
  （`timeoutMs` 字段还在，只有这一处接线被切断）。
- 靶点：`test/differential/timeout-case.test.ts`「a launch that never settles trips the same watchdog in both legs」。
- 精准红：不再是 AssertionError，而是**挂死本身**——`node --test --test-timeout=6000` 在 6 s 处报
  `test timed out after 6000ms`，随后整个文件卡在 `Promise resolution is still pending but the event loop
  has already resolved`，`timeout 45` 在 45 s 处强行终止（退出码 124）。原始输出：
  `raw/mutation-M4-hang-reproduction.log`。这就是 README §2 所述终止路径的**正向反证**：
  去掉这条接线，「无人拥有的 pending run」确实能让 runner 退不出去。
- 还原：`cp` 回备份后 `sha256 = c03c3878…8889a` 与变异前**完全相同**，靶点回到 1/1 绿。
- 定位：M4 是**取证**（证明挂死可复现），不是对 M1–M3 的替代；它对齐的是第 2 轮评审 B1。

## 三次变异后的整体确认（第 2 轮已重跑）

- 还原后重跑 `node --test test/preflight/*.test.ts test/differential/*.test.ts`：37/37 通过；
- 终局全量门禁：`timeout 300 npm test` → 187/187、exit 0、`WALL=1.68s`（见 `README.md` §1）。
