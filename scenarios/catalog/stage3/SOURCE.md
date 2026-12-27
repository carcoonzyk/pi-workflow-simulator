# stage3 — source and evidence

Family `stage3` publishes one carrier scenario together with its
defect-reproduction witness and teeth receipts. The authoring draft is
`scenarios/drafts/stage3/w8-20261218/pb8-probe-throttle.scenario.json`
(draft profile, `source.kind = synthetic`); the catalog copy keeps that `source`,
adds the catalog-profile evidence fields (`teeth`, `reviewRef`) and pins
package-relative targets. The family was promoted in `pi-workflow-simulator#118`
(commit `2141f69`).

## Target

| 项 | 值 |
| --- | --- |
| 包内资产 | `scenarios/catalog/stage3/targets/smoke-stage3.js` |
| sha256 | `d366e67baa5ed1f73576b793378ff9c6dcbc45196b825f62c0bd3bd222af97bb` |
| 作者路径 | `/absolute/project/Workspace/gitea/github/AI/AGENT/PI/PLUIN/pi-bookmark/.pi/workflows/smoke-stage3.js`（作者时刻路径，固化时逐字节物化进 catalog target） |
| carrier | `stage3/pb8-probe-throttle`（`expect.verdict = PASS`） |

## 见证与牙齿

| 项 | 值 |
| --- | --- |
| witness | `stage3/witness-pb8-merge-no-authorized-resolution`（`expect.verdict = VIOLATION`） |
| witness 资产 | `scenarios/catalog/stage3/targets/witness-pb8-merge-no-authorized-resolution.js` |
| witness sha256 | `a9164806ea570f9e305eb6a37df6151febaef8bc16bfa6b8993c1862ad376c9a` |
| 变异 | 合流任务书第 2 条（target 第 115 行）由 `**授权语义消解**：撞面冲突时按「#40 窗口/信号层、#41 探针/等待层」两侧语义都保留做最小消解…` 改为 `撞面冲突时按 git 最小消解，取舍任一侧直到能合`（保留轨迹，只改授权语义消解） |
| 点名失败判据 | `merge-task-authorized-resolution` |
| 回执 | `scenarios/catalog/stage3/teeth/pb8-probe-throttle.json`、`scenarios/catalog/stage3/teeth/witness-pb8-merge-no-authorized-resolution.json` |
| reviewRef | `pi-bookmark#40` comment `14121` |

## 证据约定

- `witnesses/witness-pb8-merge-no-authorized-resolution.scenario.json`：与 carrier 共享 `args` / `results` /
  `checks`，只把目标换成合流任务书丢失授权语义消解的 witness，因此唯一红点是 `merge-task-authorized-resolution`。
- `teeth/*.json`：每份 catalog 文档一条回执（`reference` / `witnessPath` /
  `witnessSha256` / `verdict` / `failedChecks` / `declaredFailedChecks` / `decisionRef`）。
- `test/scenario/catalog-legs.test.ts` 逐条核对回执是否由当前 witness 字节哈希而来，并用产品自身
  `checkTeeth` 重跑已发布控制；`src/catalog/command.ts` 的 `catalog:index` / `catalog:check`
  负责索引构建与摘要复核。
