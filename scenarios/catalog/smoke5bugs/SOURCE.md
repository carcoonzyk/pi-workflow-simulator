# smoke5bugs — source and evidence

Family `smoke5bugs` publishes one carrier scenario together with its
defect-reproduction witness and teeth receipts. The authoring draft is
`scenarios/drafts/smoke5bugs/w1-20261218/pb5-three-bugs.scenario.json`
(draft profile, `source.kind = synthetic`); the catalog copy adds the catalog-profile
evidence fields (`source`, `teeth`, `reviewRef`) and pins a package-relative target.

## Target

| 项 | 值 |
| --- | --- |
| 包内资产 | `scenarios/catalog/smoke5bugs/targets/smoke-5bugs.js` |
| sha256 | `48c71ea906d2eabbdfaefd0fdec081c98c88b945296cdcc068152bffd694851a` |
| 作者路径 | `.pi/workflows/smoke-5bugs.js`（作者时刻路径，固化时逐字节物化进 catalog target） |
| carrier | `smoke5bugs/pb5-three-bugs`（`expect.verdict = PASS`） |

## 见证与牙齿

| 项 | 值 |
| --- | --- |
| witness | `smoke5bugs/witness-pb5-merge-order`（`expect.verdict = VIOLATION`） |
| witness 资产 | `scenarios/catalog/smoke5bugs/targets/witness-pb5-merge-order.js` |
| witness sha256 | `2a38824ed2ff85b17132e54ea6b4972c63f1bf10595bba767fd31c9388997e33` |
| 变异 | `MERGE_ORDER = [35, 33, 34]` → `[34, 35, 33]`（保留轨迹，只改合流顺序） |
| 点名失败判据 | `merge-task-serial-order` |
| 回执 | `scenarios/catalog/smoke5bugs/teeth/pb5-three-bugs.json`、`scenarios/catalog/smoke5bugs/teeth/witness-pb5-merge-order.json` |
| reviewRef | `pi-bookmark#33` comment `14100` |

## 证据约定

- `witnesses/witness-pb5-merge-order.scenario.json`：与 carrier 共享 `args` / `results` /
  `checks`，只把目标换成反序合流 witness，因此唯一红点是 `merge-task-serial-order`。
- `teeth/*.json`：每份 catalog 文档一条回执（`reference` / `witnessPath` /
  `witnessSha256` / `verdict` / `failedChecks` / `declaredFailedChecks` / `decisionRef`）。
- `test/scenario/catalog-legs.test.ts` 逐条核对回执是否由当前 witness 字节哈希而来，并用产品自身
  `checkTeeth` 重跑已发布控制；`src/catalog/command.ts` 的 `catalog:index` / `catalog:check`
  负责索引构建与摘要复核。
