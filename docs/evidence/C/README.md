# 开工 C / C2：R1–R8 迁移台账（pi-workflow-simulator#63）

- Lane：`/mnt/tmp/lanes/pws-C2`，分支 `lane/pws-C2`，单写者
- 权威指令：`#38` comment 9655（路径契约）与 `#39` comment 9661（谓词准入），冲突处以更晚的 9661 为准
- 差分的机器可读账本：`legs-r1-r8.json`（**27 行**；每行 leg / doc / case / TS verdict+failedChecks / JSON verdict+failedChecks+execution）
- 常驻守卫：`test/scenario/catalog-legs.test.ts`（账本比对 + 回执可达性 + 产品 teeth 重跑 + probe 5 反证）

## 1. 27 条腿 → 18 个载体

| 族（catalog 目录） | 载体 | 形态 | case |
| --- | --- | --- | --- |
| `retry-context-continuity` | parallel-chains-r1-defect / -fix | 单 / 单 | defect-retry-loses-context、fix-retry-carries-context |
| `delivery-declaration-gate` | parallel-chains-r2-defect / -fix | 单 / pack(2) | defect-undelivered-counted-as-passed；fix-undelivered-not-counted、control-delivered-still-passes |
| `infra-fault-budget` | parallel-chains-r3-defect / -fix | pack(2) / 单 | defect-truncation-burns-round、control-timeout-already-infra；fix-truncation-is-infra |
| `wave-closing-denominator` | wave-gate-defect / -fix | 单 / 单 | defect-wrong-denominator、fix-denominator-excludes-skipped |
| `interrupted-run-ledger` | interrupt-ledger / interrupt-no-ledger | pack(2) / pack(2) | stop-ledger、timeout-ledger；stop-no-ledger、timeout-no-ledger |
| `concurrent-write-discipline` | concurrent-writers-same-cwd / -different-cwd / -reader、serial-writers | 单 ×4 | same-cwd-overlap、different-cwd、read-only-overlap、serial-same-cwd |
| `verdict-line-authority` | pipeline-lanes-defect / -fix | 单 / pack(5) | defect-verdict-quoted-fail；fix-verdict-line-only、control-quoted-pass、control-conflicting-lines、control-decorated-verdict-line、control-missing-verdict |
| `review-loop-budget` | bounded-review / parallel-chains-r8-defect | pack(2) / 单 | fix-bounded-rounds-exhausted、control-pass-first-round；defect-prompt-budget-missing |

合计 **18 个载体、27 个 case**，与 census 一致。

## 2. 差分结论

`legs-r1-r8.json` 的 27 行（含 R5 的四条腿：它们在审查第 2 轮由 `git show d53e176` 重导入账）在迁移时由**同一 cwd/home 的两次真实运行**产出：
旧 TS 一列取各腿 `expect`（并已实测复现），JSON 一列取 catalog case 的实际 verdict / failedChecks。
断言口径：JSON 失败名按 `<ts 名>[/<aspect>]` 折回 TS 名后，集合必须与 TS 逐字相等；`verdict` 必须相等。
结果：**27/27 全等，0 mismatch**。

## 3. 五类专项谓词的精准红

| 专项 | 载体 / 用例 | 精准红 |
| --- | --- | --- |
| last marker | `interrupted-run-ledger` 两条 no-ledger 腿 | 只红 `continuation-carries-completed-ledger*` 四读，`launch.task.json@1` 取 last marker |
| wildcard | R1 `retry-carries-current-worker-output`、R2 `reviewer-text-verdict-is-pass`、R8 prompt | 保序 wildcard（`*--- worker 上轮交付 ---*R1_…*`）而非裸 contains |
| declaration | R7 `witness-review-text-not-the-table-entry`（表项不动、reviewer 输出多一个字节） | **只红 `review-text-is-the-declared-table-entry`** |
| no-overlap | R6 `same-cwd-overlap` | 只红 `same-cwd-write-intervals-must-not-overlap` |
| prompt budget | R8 `defect-prompt-budget-missing` | 只红 `review-prompt-carries-executable-budget`（四个元素一次点名） |

## 4. 谓词准入（11 → 14）

新增且仅新增 `launch.lifecycle@1`、`launch.result@1`、`run.execution@1`；既有 11 个零改动；
census 硬编码 14（四路双向）；准入前 digest `9d190d64…51e7` 在测试内钉住，准入后 `e6d1e0ec…79e0`。
probe 5 反证：`interrupted-run-ledger/witnesses/witness-broken-premise.scenario.json` 判 VIOLATION，
failedChecks 恰为原三条（`interrupted-lane-stays-pending`、`settled-and-pending-work-coexist`、`interrupted-run-does-not-report-success`），零额外项。

## 5. 路径契约（W9/oracle 裁决）

`target.path` / `teeth.controls[].report` 接受绝对或规范化包根相对 POSIX 路径；candidates/catalog 收紧为
仅 `scenarios/catalog/` 资产（指针 `/target/path`、`/teeth/controls/N/report`、pack 的 `/cases/N/teeth/controls/0/report`）；
单一 resolver `src/scenario/compile/path.ts`（realpath + `path.relative` containment + 普通文件）。
存量：28 份旧文档的 28 个 `target.path` 与 50 个 `report` 字段全部改写；C1 两个 target 字节原样冻结（sha 不变）。

**机器路径的唯一例外**：`target.path` 与 `teeth.controls[].report` 是唯一两个由 resolver 解析的位置；
`args` 里出现的 `/mnt/tmp/...` 是**场景输入文本**（`session.worktreeRoot`、`lanes[].cwd` 会被 target
插值进 prompt），以及 `launch.text@1` 的 `contains` 证据串，它们不被解析、也不指向任何被读取的文件。
实测已发布资产中 `/mnt/tmp/lanes/` 在 `target.path`/`report` 上命中 0 处，其余命中全部属于上述两类。

## 6. 复核命令

```bash
npm run gate
npm run catalog:check
npm pack --dry-run --json
```

证据原文（命令、原始流、rc、t0/t1）在宿主证据树 `W9b/C2/evidence/` 下。
