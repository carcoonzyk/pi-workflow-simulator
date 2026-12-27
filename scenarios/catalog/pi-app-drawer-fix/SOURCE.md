# pi-app-drawer-fix — source and evidence

Family `pi-app-drawer-fix` publishes three carrier scenarios from the
`pi-app-drawer` sub-map `#35` repair waves (`W35FIX1` / `W35FIX2` / `W35FIX3`),
each together with its mutation witness and teeth receipts. The authoring drafts are
`scenarios/drafts/pi-app-drawer-fix/{f1,f2,f3}-20261211/<name>.scenario.json`
(draft profile, `source.kind = synthetic`); the catalog copies keep that `source`,
add the catalog-profile evidence fields (`teeth`, `reviewRef`) and pin
package-relative targets.

## Value triage（#127 四判据，固化前）

| 草稿路径 | KEEP/DROP | 事故可溯 | 不重复 | 牙齿咬 | 非环境偶发 | 依据 |
| --- | --- | --- | --- | --- | --- | --- |
| `scenarios/drafts/pi-app-drawer-fix/f1-20261211/f1-20261211.scenario.json` | **KEEP** | ✅ | ✅ | ✅ | ✅ | ① `source.kind = synthetic` 的 rationale 点名真实 `pi-app-drawer` 子地图 `#35` W35FIX1 修复波派发（`#55` ∥ `#56` ∥ `#59`）；`pi-app-drawer#35` 评论 `13398`（修复波就绪）明记「模拟门 PASS：f1 11 checks、f2 5、f3 5；0 failed / 0 error」且载体 `.pi/workflows/pi-app-drawer-carrier.js` sha `f83fec0d…` 零改动复用；派发票 `#55`/`#56`/`#59` 均 Closed，Resolution 为评论 `13406`/`13409`/`13407`；`#35` 评论 `13436` 为终审第 4 轮 PASS 收口；target 字节与 `onedev` 仓作者脚本 sha `f83fec0d…` 逐字节一致（= draft `target.sha256`）；② catalog 其余 200 个 case 中 carrier digest `96bbfb57…`、witness digest `6fd785c5…`、target sha `f83fec0d…`/`dd4a1cae…` 零碰撞，`pi-app-drawer-fix` findings 0；③ witness 注入 `model:"sonnet"` 实跑 `VIOLATION`、failed set 精确等于 `["no-dispatch-carries-model-or-timeout"]`，回执 sha 与 witness 字节一致；④ target 物化为包根相对 catalog 资产，脚本零时钟/网络/文件系统依赖，fresh cwd/home/空 env 复跑 PASS/VIOLATION 不变。 |
| `scenarios/drafts/pi-app-drawer-fix/f2-20261211/f2-20261211.scenario.json` | **KEEP** | ✅ | ✅ | ✅ | ✅ | ① rationale 点名 W35FIX2 修复波派发（`#57`）；`pi-app-drawer#35` 评论 `13398` 记录 f2 5 checks 模拟门 PASS，`#57` 评论 `13411` 为接线③ Resolution（撞车建议 + `alias-escalation.ts` + `observe.ts` 抽模块）；`#35` 评论 `13436` 终审 PASS；target sha `f83fec0d…` 逐字节相符；② catalog 其余 200 个 case 中 carrier digest `3758a864…`、witness digest `af5befff…`、target sha 零碰撞，family findings 0；③ witness 实跑 `VIOLATION` 且 failed set 精确等于 `["no-dispatch-carries-model-or-timeout"]`，回执 sha 一致；④ 纯 Fake Launch，fresh cwd/home/空 env 复跑 PASS/VIOLATION 不变。 |
| `scenarios/drafts/pi-app-drawer-fix/f3-20261211/f3-20261211.scenario.json` | **KEEP** | ✅ | ✅ | ✅ | ✅ | ① rationale 点名 W35FIX3 修复波派发（`#58`）；`pi-app-drawer#35` 评论 `13398` 记录 f3 5 checks 模拟门 PASS，`#58` 评论 `13416` 为接线④ Resolution（违规 App 拒上架 + `staleConfig` 域 + 白名单）；`#35` 评论 `13436` 终审 PASS；target sha `f83fec0d…` 逐字节相符；② catalog 其余 200 个 case 中 carrier digest `20be15a2…`、witness digest `5cff861a…`、target sha 零碰撞，family findings 0；③ witness 实跑 `VIOLATION` 且 failed set 精确等于 `["no-dispatch-carries-model-or-timeout"]`，回执 sha 一致；④ 纯 Fake Launch，fresh cwd/home/空 env 复跑 PASS/VIOLATION 不变。 |

结论：3/3 KEEP → 真固化进 `scenarios/catalog/pi-app-drawer-fix/`；无 DROP。
草稿原件留在 `scenarios/drafts/`（同 #135/#136/#140/#142 样板，字节未改）。

## Target

| 项 | 值 |
| --- | --- |
| 包内资产 | `scenarios/catalog/pi-app-drawer-fix/targets/pi-app-drawer-carrier.js` |
| sha256 | `f83fec0d9c27819d139608a9e777b1ee87dcd757b684f10b8562d6ab1528e4be` |
| 作者路径 | draft 记录 `/absolute/project/Workspace/gitea/github/AI/AGENT/PI/PLUIN/pi-app-drawer/.pi/workflows/pi-app-drawer-carrier.js`（旧 gitea 路径已不存在；当前 `onedev` 仓同路径文件与 draft `target.sha256` 逐字节相符，固化时物化进 catalog target） |
| carrier | `pi-app-drawer-fix/f1-20261211`（`expect.verdict = PASS`，11 checks / 6 launches，carrier sha256 `5d805639dea38d0c08c23d7aa6ac4a51195954a067b8eac2584c8d815bd0a544`） |
| carrier | `pi-app-drawer-fix/f2-20261211`（`expect.verdict = PASS`，5 checks / 2 launches，carrier sha256 `b32e367c622b9b149f0b4acc52cc19cad49c1465722993ddf306bb97a018d605`） |
| carrier | `pi-app-drawer-fix/f3-20261211`（`expect.verdict = PASS`，5 checks / 2 launches，carrier sha256 `20e6ddcdbe1a125a00ab9476c0a51295cd664141ce2f464881fee622ac2ae5de`） |

## 见证与牙齿

三份 carrier 各配一条 mutation witness（共用同一变异目标的相同字节）：

| carrier | witness | witness 资产 sha256 |
| --- | --- | --- |
| `f1-20261211` | `pi-app-drawer-fix/witness-f1-model-param`（witness sha256 `c50294d6e83ea64e49c4d8278c53c078162bb5d1cc442284651dfb045e1c1a16`） | `dd4a1caec8e51a24132402b25bd71bebba8ea85be7e6a55940732b4cb0729e22` |
| `f2-20261211` | `pi-app-drawer-fix/witness-f2-model-param`（witness sha256 `aa957c04f83f7ae9ba0228eb0f66f978cecedfe425267b864a2b25610c7cdb66`） | `dd4a1caec8e51a24132402b25bd71bebba8ea85be7e6a55940732b4cb0729e22` |
| `f3-20261211` | `pi-app-drawer-fix/witness-f3-model-param`（witness sha256 `a7e8580f8405b34f6db06a4933d590e793824e2138b9f5235837a32335537bc2`） | `dd4a1caec8e51a24132402b25bd71bebba8ea85be7e6a55940732b4cb0729e22` |

| 项 | 值 |
| --- | --- |
| 变异 | carrier 目标第 200 行 `output: reportPathFor(...)` 之后新增一行 `model: "sonnet",`（`dispatch()` 的 `opts` 对象；命中派发禁令 L4：禁止 `model` / `timeoutMs`；其余轨迹不变） |
| 点名失败判据 | `no-dispatch-carries-model-or-timeout`（`dispatch.shape@1`，`forbidParams = ["model","timeoutMs"]`） |
| witness 资产 | `scenarios/catalog/pi-app-drawer-fix/targets/witness-f{1,2,3}-model-param.js`（三份字节相同） |
| 回执 | `teeth/f1-20261211.json`、`teeth/f2-20261211.json`、`teeth/f3-20261211.json` 与 `teeth/witness-f{1,2,3}-model-param.json`（回执 sha256 依次为 `f5fba5f6…` / `22d66067…` / `3e1a6491…`，各对内容字节相同） |
| reviewRef | `pi-app-drawer#35` comment `13436`（子地图 `#35` 终审第 4 轮 PASS 收口；`#35` comment `13398` 为三份草稿的模拟门 PASS 记录，`#55/#56/#59/#57/#58` 各自 Resolution 见 triage 表） |

## 证据约定

- `witnesses/witness-f{1,2,3}-model-param.scenario.json`：与对应 carrier 共享 `args` / `results` /
  `checks` / `context` / `source` / `reviewRef`，只把目标换成注入禁用参数的 witness，因此唯一红点是
  `no-dispatch-carries-model-or-timeout`。
- `teeth/*.json`：每份 catalog 文档一条回执（`reference` / `witnessPath` /
  `witnessSha256` / `verdict` / `failedChecks` / `declaredFailedChecks` / `decisionRef`）。
- `test/scenario/catalog-legs.test.ts` 逐条核对回执是否由当前 witness 字节哈希而来，并用产品自身
  `checkTeeth` 重跑已发布控制；`src/catalog/command.ts` 的 `catalog:index` / `catalog:check`
  负责索引构建与摘要复核。
