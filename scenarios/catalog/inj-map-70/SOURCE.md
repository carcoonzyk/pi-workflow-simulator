# inj-map-70 — source and evidence

Family `inj-map-70` publishes one carrier scenario together with its mutation
witness and teeth receipts. The authoring draft is
`scenarios/drafts/inj-map-70/inj-70-map.scenario.json` (draft profile; the draft
carries no `source`); the catalog copy adds the catalog-profile evidence fields
(`source`, `teeth`, `reviewRef`) and pins a package-relative target.

## Target

| 项 | 值 |
| --- | --- |
| 包内资产 | `scenarios/catalog/inj-map-70/targets/inj-70-map.js` |
| sha256 | `a6ae8a75314b329a1fe789a42fc17b69fc3b6746d50d095a26b3d9e5cd6cd394` |
| 作者路径 | `.pi/workflows/inj-70-map.js`（draft 记为 `pi-inject` 仓作者路径；固化时逐字节物化进 catalog target，源文件与 draft `target.sha256` 逐字节相符） |
| carrier | `inj-map-70/inj-70-map`（`expect.verdict = PASS`，1 check / 15 launches） |
| 运行上下文 | `context.cwd = /mnt/tmp/inj70-cwd`（draft 的 gitea 作者路径已不存在；固化时钉到可运行的 cwd，caller 仍可用 `--cwd` 覆盖） |

## 见证与牙齿

| 项 | 值 |
| --- | --- |
| witness | `inj-map-70/witness-inj-70-skip-audit`（`expect.verdict = VIOLATION`） |
| witness 资产 | `scenarios/catalog/inj-map-70/targets/witness-inj-70-skip-audit.js` |
| witness 资产 sha256 | `cef3b2ac1decc6e56b6950cfdc4831e2b34d882de01efe15774be77e70cd2218` |
| 变异 | 组合审查 launch 被替换为直接伪造 PASS 判词（不再发起 `audit` 子代理）；witness 结果表相应删去 `audit` 条目，其余 14 条轨迹不变 |
| 点名失败判据 | `audit-once` |
| 回执 | `scenarios/catalog/inj-map-70/teeth/inj-70-map.json`、`scenarios/catalog/inj-map-70/teeth/witness-inj-70-skip-audit.json` |
| reviewRef | `pi-inject#70` comment `14367` |

## 证据约定

- `witnesses/witness-inj-70-skip-audit.scenario.json`：与 carrier 共享 `args` / `checks` /
  `context` / `source` / `reviewRef`；目标换成跳过 `audit` 的 witness 资产，并删去
  witness 不再消费的 `audit` 结果条目，因此运行正常结束且唯一红点是 `audit-once`
  （`launch.count@1` 期望 1 次实际 launch，实见 0 次）。
- `teeth/*.json`：每份 catalog 文档一条回执（`reference` / `witnessPath` /
  `witnessSha256` / `verdict` / `failedChecks` / `declaredFailedChecks` / `decisionRef`）。
- `test/scenario/catalog-legs.test.ts` 逐条核对回执是否由当前 witness 字节哈希而来，并用产品自身
  `checkTeeth` 重跑已发布控制；`src/catalog/command.ts` 的 `catalog:index` / `catalog:check`
  负责索引构建与摘要复核。
