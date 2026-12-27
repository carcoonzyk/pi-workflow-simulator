# pb-fix-wire-lane — source and evidence

Family `pb-fix-wire-lane` publishes one carrier scenario together with its mutation
witness and teeth receipts. The authoring draft is
`scenarios/drafts/pb-fix-wire-lane/w1-20261224/pb-fix-wire-loop-happy.scenario.json`
(draft profile; it carries no catalog-profile evidence fields); the catalog copy adds
`source`, `teeth` and `reviewRef` and pins a package-relative target. `source.kind = synthetic`:
the scenario is an authored happy-path replay of the `pi-bookmark#90` B1 rework repair-loop
workflow `pb-fix-wire-lane.js` (validate=valid / simulate=PASS 7 checks 2 calls at comment
`14424`; real run `05bf158d` settled r1 PASSED — worker `5973a864` / reviewer `1aabff2f`,
verdict PASS / blockers 0 — comment `14425`, merged `e96b8c3`), not a defect reproduction.

## Value triage（#127 闸门，固化前）

| 草稿路径 | KEEP/DROP | 事故可溯 | 不重复 | 牙齿咬 | 非环境偶发 | 依据 |
| --- | --- | --- | --- | --- | --- | --- |
| `scenarios/drafts/pb-fix-wire-lane/w1-20261224/pb-fix-wire-loop-happy.scenario.json` | **KEEP** | ✅ | ✅ | ✅ | ✅ | ① `source.kind = synthetic` 的 rationale 点名真实 `pi-bookmark#90` B1 返工事故与修复循环 lane（评论 `14424` validate/simulate PASS 记录、评论 `14425` r1 PASSED / 合流 e96b8c3）；`reviewRef = pi-bookmark#90` comment `14425` 真实存在；target 字节与 onedev 检出作者文件 `.pi/workflows/pb-fix-wire-lane.js` sha256 `c4d956b8…` 逐字节一致（draft `target.sha256` 同值）；② exact case digest、witness digest、behavior digest 与 target sha 在既有 192 个 catalog case 中零碰撞，catalog 内无 `pb-fix-wire-lane` 先存条目；③ witness 经 CLI/Codemode/产品 `checkTeeth` 实测 `VIOLATION` + failed set 精确等于 `["worker-brief-hotfiles"]`，回执 sha 绑定 witness 字节；④ target 为包根相对 `scenarios/catalog/**`，脚本无时钟/网络/文件系统依赖；独立 cwd + 空 env 复跑 PASS/VIOLATION 不变。 |

## Target

| 项 | 值 |
| --- | --- |
| 包内资产 | `scenarios/catalog/pb-fix-wire-lane/targets/pb-fix-wire-lane.js` |
| sha256 | `c4d956b8bde901fc6fb13121b81ba07335e249e60de78c779331b415a0ad6e60` |
| 作者路径 | draft 记录 `/absolute/project/Workspace/gitea/github/AI/AGENT/PI/PLUIN/pi-bookmark/.pi/workflows/pb-fix-wire-lane.js`（旧 gitea 路径已不存在；当前 onedev 检出 `…/onedev/…/pi-bookmark/.pi/workflows/pb-fix-wire-lane.js` 与 draft `target.sha256` 逐字节相符，固化时物化进 catalog target） |
| carrier | `pb-fix-wire-lane/pb-fix-wire-loop-happy`（`expect.verdict = PASS`，7 checks / 2 launches） |

## 见证与牙齿

| 项 | 值 |
| --- | --- |
| witness | `pb-fix-wire-lane/witness-worker-brief-drops-tdd`（`expect.verdict = VIOLATION`） |
| witness 资产 | `scenarios/catalog/pb-fix-wire-lane/targets/witness-worker-brief-drops-tdd.js` |
| witness 资产 sha256 | `0c88d98c0c42745415e340ae781d423e25bd0cc3e442c5093f619e0c767464f1` |
| 变异 | target 第 79 行 `workerTask()` 的 `按 TDD：先写可编译测试实测红，再最小实现转绿；` 替换为 `直接改码；`（仅去掉 worker 简报的 TDD 双轨要求；launch 轨迹、顺序、participants 与 loop 返回值不变） |
| 点名失败判据 | `worker-brief-hotfiles`（`launch.text@1`：worker.r1 task 缺少 `contains[4] "TDD"`） |
| 回执 | `scenarios/catalog/pb-fix-wire-lane/teeth/pb-fix-wire-loop-happy.json`、`scenarios/catalog/pb-fix-wire-lane/teeth/witness-worker-brief-drops-tdd.json` |
| reviewRef | `pi-bookmark#90` comment `14425`（循环 lane r1 PASSED / verdict PASS / blockers 0 / 合流 e96b8c3） |

## 证据约定

- `witnesses/witness-worker-brief-drops-tdd.scenario.json`：与 carrier 共享 `source` / `context` /
  `args` / `results` / `checks` / `reviewRef`，只把目标换成去掉 TDD 要求的 witness，并把 `expect`
  改为 `VIOLATION` + `failedChecks = ["worker-brief-hotfiles"]`；因此唯一红点就是 `worker-brief-hotfiles`。
- `teeth/*.json`：每份 catalog 文档一条回执（`reference` / `witnessPath` /
  `witnessSha256` / `verdict` / `failedChecks` / `declaredFailedChecks` / `decisionRef`）。
- `test/scenario/catalog-legs.test.ts` 逐条核对回执是否由当前 witness 字节哈希而来，并用产品自身
  `checkTeeth` 重跑已发布控制；`src/catalog/command.ts` 的 `catalog:index` / `catalog:check`
  负责索引构建与摘要复核。
- `context.cwd` 与 `args.lane.*` 是作者时刻的本机路径字符串（draft 原样）；目标脚本只把它们拼进
  任务简报文本，不 stat 文件系统，运行时由 `--cwd` / harness 提供真实工作目录。
