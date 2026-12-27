# pi-app-drawer-audit — source and evidence

Family `pi-app-drawer-audit` publishes one carrier scenario together with its
mutation witness and teeth receipts. The authoring draft is
`scenarios/drafts/pi-app-drawer-audit/map35-closed-20261212/map35-closed-20261212.scenario.json`
(draft profile, `source.kind = synthetic`); the catalog copy keeps that `source`
and adds the catalog-profile evidence fields (`teeth`, `reviewRef`) while pinning a
package-relative target.

## Value triage（#127 四判据，固化前）

| 草稿路径 | KEEP/DROP | 事故可溯 | 不重复 | 牙齿咬 | 非环境偶发 | 依据 |
| --- | --- | --- | --- | --- | --- | --- |
| `scenarios/drafts/pi-app-drawer-audit/map35-closed-20261212/map35-closed-20261212.scenario.json` | **KEEP** | ✅ | ✅ | ✅ | ✅ | ① `source.kind = synthetic` 的 rationale 点名真实 `pi-app-drawer` post-#35 意图偏离审计派发（子地图 `#2` 内核 / `#4` 生态接入，3 条只读 reviewer lane）；审计结论见 `pi-app-drawer#4` 评论 `13438`（本族 `reviewRef`）与 `pi-app-drawer#2` 评论 `13437`，target 字节与作者时刻 workflow 脚本 sha256 `f35bd144…` 逐字节一致；② 其余 184 个 catalog case 中 exact-case digest、target sha256 与 reference 零碰撞，无 `exact-duplicate` / `mechanism-candidate`；③ mutation witness 注入 `model: "sonnet"` 后实跑 `VIOLATION`，failed set 精确等于 `["no-model-or-timeout"]`，回执 sha 与 witness 字节一致；④ target 物化为包根相对 catalog 资产，脚本零时钟/网络/文件系统依赖；独立 cwd + 空 env 复跑 PASS/VIOLATION 不变。 |

## Target

| 项 | 值 |
| --- | --- |
| 包内资产 | `scenarios/catalog/pi-app-drawer-audit/targets/pi-app-drawer-intent-audit.js` |
| sha256 | `f35bd1444b2e340b9e47b559b86ea473b0e7e5bdd53042620a95e7c47c358b57` |
| 作者路径 | draft 记录 `/absolute/project/Workspace/gitea/github/AI/AGENT/PI/PLUIN/pi-app-drawer/.pi/workflows/pi-app-drawer-intent-audit.js`（旧 gitea 路径已不存在；当前 `onedev` 仓同路径文件与 draft `target.sha256` 逐字节相符，固化时物化进 catalog target） |
| carrier | `pi-app-drawer-audit/map35-closed-20261212`（`expect.verdict = PASS`，8 checks / 3 launches） |

## 见证与牙齿

| 项 | 值 |
| --- | --- |
| witness | `pi-app-drawer-audit/witness-map35-closed-model-param`（`expect.verdict = VIOLATION`） |
| witness 资产 | `scenarios/catalog/pi-app-drawer-audit/targets/witness-map35-closed-model-param.js` |
| witness 资产 sha256 | `994a97641d359dbc36be6447e1e6b15376ba58ce8d93fd74e83eaa062925809b` |
| 变异 | target 的 `items.push` 新增 `model: "sonnet"`（命中派发禁令 L2：禁止 `model` / `timeoutMs`；其余轨迹不变） |
| 点名失败判据 | `no-model-or-timeout` |
| 回执 | `scenarios/catalog/pi-app-drawer-audit/teeth/map35-closed-20261212.json`、`scenarios/catalog/pi-app-drawer-audit/teeth/witness-map35-closed-model-param.json` |
| reviewRef | `pi-app-drawer#4` comment `13438`（`pi-app-drawer#2` comment `13437` 为内核 lane 的同期审计结论） |

## 证据约定

- `witnesses/witness-map35-closed-model-param.scenario.json`：与 carrier 共享 `args` / `results` /
  `checks` / `context` / `source`，只把目标换成注入禁用参数的 witness，因此唯一红点是
  `no-model-or-timeout`。
- `teeth/*.json`：每份 catalog 文档一条回执（`reference` / `witnessPath` /
  `witnessSha256` / `verdict` / `failedChecks` / `declaredFailedChecks` / `decisionRef`）。
- `test/scenario/catalog-legs.test.ts` 逐条核对回执是否由当前 witness 字节哈希而来，并用产品自身
  `checkTeeth` 重跑已发布控制；`src/catalog/command.ts` 的 `catalog:index` / `catalog:check`
  负责索引构建与摘要复核。
