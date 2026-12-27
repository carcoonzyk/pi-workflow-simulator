# pb-session-wayfinder — source and evidence

Family `pb-session-wayfinder` publishes one carrier scenario together with its
mutation witness and teeth receipts. The authoring draft is
`scenarios/drafts/pb-session-wayfinder/w1-20261223/pb-session-research.scenario.json`
(draft profile; it carries no `source`, `teeth` or `reviewRef`); the catalog copy
adds the catalog-profile evidence fields (`source`, `teeth`, `reviewRef`) and pins a
package-relative target. The draft bytes are left untouched.

## Value triage（#127 四判据，固化前）

| 草稿路径 | KEEP/DROP | 事故可溯 | 不重复 | 牙齿咬 | 非环境偶发 | 依据 |
| --- | --- | --- | --- | --- | --- | --- |
| `scenarios/drafts/pb-session-wayfinder/w1-20261223/pb-session-research.scenario.json` | **KEEP** | ✅ | ✅ | ✅ | ✅ | ① `source.kind = synthetic`，rationale 点名真实 `infra#70` 会话特性适配地图（Closed；开工留痕 `infra#70` 评论 `14393` 记录 validate=valid、simulate=PASS 10 checks / 5 calls、真实 workflow run `76190719-de40-4bff-8db1-b411138bc551` 与仿真报告落盘路径；5 张 research 子票 `infra#71`–`infra#75` 全部 Closed，Resolution 评论 `14394`–`14398`）；authoring target 与 onedev 仓同路径文件 sha256 `5d870284…` 逐字节相符（等于 draft `target.sha256`）；原始仿真报告仍在 pi-bookmark `.pi/artifacts/runs/draft/pb-session-wayfinder--pb-session-research/0f017939…/5d870284…/20261223T151400365Z-ca6a9f7b/report.json`（PASS / 10 checks / 5 launches）。② `analyzeScenarioTree` 扫 catalog 固化后 146 文件 / 194 cases：无任何 finding 涉及本族（既有 2 `exact-duplicate` + 4 `mechanism-candidate` 均为其它族存量）；reference `pb-session-wayfinder/pb-session-research`、target sha `5d870284…`（carrier）与 `31755360…`（witness）在其它族零碰撞；behavior digest（`args` / `results` / `checks` / `expect`）在本族之外零碰撞。③ mutation witness 把 r73 的派发 `agent` 从 `debugger` 改成 `worker` 后实跑 `VIOLATION`，failed set 精确等于 `["all-readers-debugger"]`（`launch.declarations@1` 点名 r73@1 声明 `debugger` 实发 `worker`）；回执 sha 与 witness 字节一致；`catalog-legs` 重跑与三条破坏性变异证红。④ target 物化为包根相对 catalog 资产；脚本零 `Date` / `Math.random` / `setTimeout` / `process` / `fetch` / `require(` / `import(` / `node:fs` 依赖（token 扫描 0 命中）；独立 cwd + 独立 home + 空 env 复跑 carrier `PASS` / witness `VIOLATION` 不变。 |

结论：1/1 KEEP → 真固化进 `scenarios/catalog/pb-session-wayfinder/`；无 DROP。

## Target

| 项 | 值 |
| --- | --- |
| 包内资产 | `scenarios/catalog/pb-session-wayfinder/targets/wayfinder-pb-session-research.js` |
| sha256 | `5d870284e15d88cc3147969d946365e818a6e8966e8b9fec57883a8205d8d1b8` |
| 作者路径 | draft 记录 `/absolute/project/Workspace/gitea/github/AI/AGENT/PI/PLUIN/pi-bookmark/.pi/workflows/wayfinder-pb-session-research.js`（旧 gitea 路径已不存在；当前 `onedev` 仓同路径文件与 draft `target.sha256` 逐字节相符，固化时物化进 catalog target） |
| carrier | `pb-session-wayfinder/pb-session-research`（`expect.verdict = PASS`，10 checks / 5 launches） |
| 运行上下文 | `context.cwd = /mnt/tmp/wfsim-142-cwd`（draft 的 gitea 作者路径已不存在；固化时钉到可运行的 cwd，caller 仍可用 `--cwd` 覆盖） |

## 见证与牙齿

| 项 | 值 |
| --- | --- |
| witness | `pb-session-wayfinder/witness-r73-worker-agent`（`expect.verdict = VIOLATION`） |
| witness 资产 | `scenarios/catalog/pb-session-wayfinder/targets/witness-r73-worker-agent.js` |
| witness 资产 sha256 | `31755360b10e58f0e681dfa45a0306cf6a6800af96b67ec5cef4ca3bc0a6f155` |
| 变异 | research 子票 r73 的 launch `agent: "debugger"` 改为 `ticket.key === "r73" ? "worker" : "debugger"`（只读 research 扇出里混入一个 worker 派发；其余 4 条轨迹与全部 task 文本不变） |
| 点名失败判据 | `all-readers-debugger`（`launch.declarations@1`：`launch r73@1 named agent 'worker', but the declaration says 'debugger'`） |
| 回执 | `scenarios/catalog/pb-session-wayfinder/teeth/pb-session-research.json`、`scenarios/catalog/pb-session-wayfinder/teeth/witness-r73-worker-agent.json` |
| reviewRef | `infra#70` comment `14393` |

## 证据约定

- `witnesses/witness-r73-worker-agent.scenario.json`：与 carrier 共享 `args` / `results` /
  `checks` / `context` / `source` / `reviewRef`，只把目标换成注入 `worker` 派发的 witness，
  并把 `expect` 改为 `VIOLATION` + `failedChecks = ["all-readers-debugger"]`，因此唯一红点是
  `all-readers-debugger`。
- `teeth/*.json`：每份 catalog 文档一条回执（`reference` / `caseName` / `witnessPath` /
  `witnessSha256` / `verdict` / `failedChecks` / `declaredFailedChecks` / `decisionRef`）。
- `test/scenario/catalog-legs.test.ts` 逐条核对回执是否由当前 witness 字节哈希而来，并用产品自身
  `checkTeeth` 重跑已发布控制；`test/scenario/catalog-corpus-replay.test.ts` 重放每个 catalog
  carrier 声明的 verdict 与 failed set；`src/catalog/command.ts` 的 `catalog:index` /
  `catalog:check` 负责索引构建与摘要复核。
