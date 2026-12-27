# pi-app-drawer-64 — source and evidence

Family `pi-app-drawer-64` publishes one carrier scenario together with its mutation
witness and teeth receipts. The authoring draft is
`scenarios/drafts/pi-app-drawer-64/w1-20261212/w1-20261212.scenario.json`
(draft profile, `source.kind = synthetic`); the catalog copy adds the catalog-profile
evidence fields (`teeth`, `reviewRef`) and pins a package-relative target.

## Target

| 项 | 值 |
| --- | --- |
| 包内资产 | `scenarios/catalog/pi-app-drawer-64/targets/pi-app-drawer-64-waves.js` |
| sha256 | `ba2b1c3aef1a379c81fd0174f7342cd13acb8095ded3cc168a71734130f59601` |
| 作者路径 | `.pi/workflows/pi-app-drawer-64-waves.js`（draft 记为 `pi-app-drawer` 仓作者路径；固化时逐字节物化进 catalog target，源文件与 draft `target.sha256` 逐字节相符） |
| carrier | `pi-app-drawer-64/w1-20261212`（`expect.verdict = PASS`，14 checks / 8 launches） |

## 见证与牙齿

| 项 | 值 |
| --- | --- |
| witness | `pi-app-drawer-64/witness-w1-model-param`（`expect.verdict = VIOLATION`） |
| witness 资产 | `scenarios/catalog/pi-app-drawer-64/targets/witness-w1-model-param.js` |
| witness 资产 sha256 | `7937006edc2cb9eaf1915529c4e5226f4b8bf5c881531eaba60c5bfe5fd0f18c` |
| 变异 | worker 派发对象新增 `model: "sonnet"`（命中派发禁令 L2：禁止 `model` / `timeoutMs`；其余轨迹不变） |
| 点名失败判据 | `no-model-or-timeout` |
| 回执 | `scenarios/catalog/pi-app-drawer-64/teeth/w1-20261212.json`、`scenarios/catalog/pi-app-drawer-64/teeth/witness-w1-model-param.json` |
| reviewRef | `pi-app-drawer#64` comment `13458` |

## 证据约定

- `witnesses/witness-w1-model-param.scenario.json`：与 carrier 共享 `args` / `results` /
  `checks` / `context` / `source`，只把目标换成注入禁用参数的 witness，因此唯一红点是
  `no-model-or-timeout`。
- `teeth/*.json`：每份 catalog 文档一条回执（`reference` / `witnessPath` /
  `witnessSha256` / `verdict` / `failedChecks` / `declaredFailedChecks` / `decisionRef`）。
- `test/scenario/catalog-legs.test.ts` 逐条核对回执是否由当前 witness 字节哈希而来，并用产品自身
  `checkTeeth` 重跑已发布控制；`src/catalog/command.ts` 的 `catalog:index` / `catalog:check`
  负责索引构建与摘要复核。
