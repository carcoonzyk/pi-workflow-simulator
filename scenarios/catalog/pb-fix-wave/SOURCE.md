# pb-fix-wave — source and evidence

Family `pb-fix-wave` publishes one carrier scenario together with its mutation
witness and teeth receipts. The authoring draft is
`scenarios/drafts/pb-fix-wave/w1-20261223/pb-fix-wave-happy.scenario.json`
(draft profile, no `source`); the catalog copy adds the catalog-profile evidence
fields (`source`, `teeth`, `reviewRef`) and pins package-relative targets.

## Value triage（#127 四判据，固化前）

| 草稿路径 | KEEP/DROP | 事故可溯 | 不重复 | 牙齿咬 | 非环境偶发 | 依据 |
| --- | --- | --- | --- | --- | --- | --- |
| `scenarios/drafts/pb-fix-wave/w1-20261223/pb-fix-wave-happy.scenario.json` | **KEEP** | ✅ | ✅ | ✅ | ✅ | ① 真实 `pi-bookmark#90` 地图的修复波次可溯：`source.kind = synthetic` 的 rationale 点名 `pb-fix-wave` 四 lane 派发（`pb99-sid8` / `pb96-clone-fork` / `pb97-tree-branch` / `pb98-reload-restart`），`pi-bookmark#90` 评论 `14417` 记录本草稿 `validate=valid, simulate=PASS (12 checks / 8 calls / expectationMatched=true)`，评论 `14421` 记录真实 run `47830724-55c8-4502-94a7-49e27c4b333c` 返回 `ok` 四 lane 全 `PASSED`，评论 `14431` 为终局 `MAP VERDICT PASS` 收口；target 字节与作者时刻脚本 `375a9a8a…` 逐字节一致（= draft `target.sha256`）；② 194 个 catalog case 中 carrier digest `85cf4483…`、witness digest `929d48d6…`、target sha `375a9a8a…`/`a39ff57b…` 与其它 192 个 case 零碰撞，reference `pb-fix-wave/pb-fix-wave-happy` 唯一，family findings 0（零 `exact-duplicate` / `mechanism-candidate` / `reference-conflict`）；③ mutation witness 把 reviewer launch 第 127 行 `agent: "reviewer"` 改为 `"worker"`，实跑 `VIOLATION` 且 failed set 精确等于 `["participants-declared"]`（11 pass / 1 fail），两份回执 `witnessSha256` 与 witness 字节一致；carrier 实跑 `PASS` 12/12；④ target 物化为包根相对 catalog 资产且 sha 对上，脚本为纯 Fake Launch 无时钟/网络/文件系统依赖；fresh cwd + 空 env 复跑 PASS/VIOLATION 不变，公开树 Actions 四 job 全绿。 |

## Target

| 项 | 值 |
| --- | --- |
| 包内资产 | `scenarios/catalog/pb-fix-wave/targets/pb-fix-wave.js` |
| sha256 | `375a9a8a514c85f56b66418537931f3b4427dfadfe881c94f387772ae4999397` |
| 作者路径 | `/absolute/project/Workspace/gitea/github/AI/AGENT/PI/PLUIN/pi-bookmark/.pi/workflows/pb-fix-wave.js`（旧 gitea 路径已不存在；当前 `onedev` 仓同工作流文件 `.pi/workflows/pb-fix-wave.js` 与 draft `target.sha256` 逐字节相符，固化时物化进 catalog target） |
| carrier | `pb-fix-wave/pb-fix-wave-happy`（`expect.verdict = PASS`，12 checks / 8 launches） |
| source | `synthetic`（真实 `pi-bookmark#90` 修复波次派发回放；评论 14417 / 14421 / 14431） |

## 见证与牙齿

| 项 | 值 |
| --- | --- |
| witness | `pb-fix-wave/witness-reviewer-agent-worker`（`expect.verdict = VIOLATION`） |
| witness 资产 | `scenarios/catalog/pb-fix-wave/targets/witness-reviewer-agent-worker.js` |
| witness 资产 sha256 | `a39ff57b057880dc257a6d16deaa335c89eb84aef6e71441397a4ed351c02e38` |
| 变异 | 第 127 行 reviewer launch 的 `agent: "reviewer"` 改为 `agent: "worker"`（角色身份漂移；8 次 launch 与任务书字节不变） |
| 点名失败判据 | `participants-declared`（`launch.declarations@1`：launch 具名 agent 与声明不一致） |
| 回执 | `scenarios/catalog/pb-fix-wave/teeth/pb-fix-wave-happy.json`、`scenarios/catalog/pb-fix-wave/teeth/witness-reviewer-agent-worker.json` |
| witness scenario sha256 | `c652e40c2efb70ecc3b218f7feb615c9bdf5f22ee00cada0bdcef3b069992916` |
| reviewRef | `pi-bookmark#90` comment `14431`（终局复审 `MAP VERDICT PASS` 收口；14417 为仿真记录，14421 为真实 run 返回记录） |

## 证据约定

- `witnesses/witness-reviewer-agent-worker.scenario.json`：与 carrier 共享 `args` / `results` /
  `checks` / `source` / `reviewRef`，只把目标换成 reviewer 身份漂移的 witness，因此唯一红点是
  `participants-declared`。
- `teeth/*.json`：每份 catalog 文档一条回执（`reference` / `witnessPath` /
  `witnessSha256` / `verdict` / `failedChecks` / `declaredFailedChecks` / `decisionRef`）。
- `test/scenario/catalog-legs.test.ts` 逐条核对回执是否由当前 witness 字节哈希而来，并用产品自身
  `checkTeeth` 重跑已发布控制；`src/catalog/command.ts` 的 `catalog:index` / `catalog:check`
  负责索引构建与摘要复核。
