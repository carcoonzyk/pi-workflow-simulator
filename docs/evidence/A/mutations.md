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

## 三次变异后的整体确认

- 还原后重跑 `node --test test/preflight/*.test.ts test/differential/*.test.ts`：36/36 通过；
- 终局全量门禁：`timeout 300 npm test` → 185/185、exit 0、`WALL=1.30s`（见 `README.md` §1）。
