# pi-bookmark-construction — source and evidence

Family `pi-bookmark-construction` publishes three carrier scenarios together with
their mutation witnesses and teeth receipts. The authoring drafts are
`scenarios/drafts/pi-bookmark-construction/w{1,2,3}-20261218/pb-{construction,finish,wiring}.scenario.json`
(draft profile; they already carry `source`, but no `teeth` / `reviewRef`); the
catalog copies add the catalog-profile evidence fields (`teeth`, `reviewRef`) and
pin package-relative targets. `source.kind = synthetic`: the scenarios are authored
replays of the `pi-bookmark#1` wayfinder construction / finish / wiring workflows,
not defect reproductions. The draft runs are real ReportV2 artifacts under
`/mnt/tmp/pb-workflow-cwd/.pi/artifacts/runs/draft/pi-bookmark-construction--*/`
(`pb-construction` PASS 44 calls / 37 checks; `pb-finish` PASS 8 calls / 15 checks;
`pb-wiring` PASS 4 calls / 11 checks), with target sha256 equal to the draft pins.

## Value triage（#127 四判据，固化前）

| 草稿路径 | KEEP/DROP | 事故可溯 | 不重复 | 牙齿咬 | 非环境偶发 | 依据 |
| --- | --- | --- | --- | --- | --- | --- |
| `scenarios/drafts/pi-bookmark-construction/w1-20261218/pb-construction.scenario.json` | **KEEP** | ✅ | ✅ | ✅ | ✅ | ① `source.kind = synthetic` 的 rationale 点名真实 `pi-bookmark#1` 地图书与施工票 `#18–#30`（5 band 并行 + 跨 lane 依赖门 + worker→reviewer→串行合流 + band/整图审查）；真实 draft run 报告 `…/draft/pi-bookmark-construction--pb-construction/12e73a8c…/dad94dcd…/20261218T004606456Z-ffc4e370/report.json` 为 PASS / 44 calls / 0 failed；`pi-bookmark#1` comment `14088` 记录整图意图审查 r2 PASS（31/31 Closed，map HEAD `84b179d`）；target 字节与 onedev 作者脚本 sha256 `dad94dcd…` 逐字节相符（= draft `target.sha256`）；② 固化前 `analyzeScenarioTree` 扫 255 文件 / 283 cases 无任何 finding 涉及本族，exact-case digest `49aa395f…`、target sha `dad94dcd…` 与其它 case 零碰撞，reference 唯一；③ mutation witness 在 reviewer 任务书注入 `npm run gate`（第 174 行），实跑 `VIOLATION` 且 failed set 精确等于 `["review-task-no-gate-rerun"]`（36 pass / 1 fail），两份回执 sha 绑定 witness 字节；④ target 为包根相对 catalog 资产，脚本无时钟/网络/文件系统依赖；独立 cwd + 空 env 复跑 PASS/VIOLATION 不变。 |
| `scenarios/drafts/pi-bookmark-construction/w2-20261218/pb-finish.scenario.json` | **KEEP** | ✅ | ✅ | ✅ | ✅ | ① rationale 点名主工作流在 `#28` 合流门禁红后停止的真实收尾流程（`#28` 冲突修复 → fresh review → 串行合流 → surface band 审查 → `#30` 验收 → 整图审查）；真实 draft run 报告 `…/draft/pi-bookmark-construction--pb-finish/70a9ec6c…/17789b3a…/20261218T031249727Z-a4bae2c0/report.json` 为 PASS / 8 calls / 0 failed；`pi-bookmark#28` comment `14082` 记录评审 PASS 与串行合流 HEAD `bbec951`；target 字节与 onedev 作者脚本 sha256 `17789b3a…` 相符（= draft `target.sha256`）；② 固化前 exact-case digest `a531aecb…`、target sha `17789b3a…` 与其它 case 零碰撞，findings 0，reference 唯一；③ mutation witness 在 `#28` 修复任务书保留旧符号名 `DUE_LIST_TITLE`（第 99 行 `DUE_LIST_TITLE→DUE_BLOCK_TITLE` 改为 `DUE_LIST_TITLE→DUE_LIST_TITLE`），实跑 `VIOLATION` 且 failed set 精确等于 `["fix-task-has-ruling"]`（14 pass / 1 fail），两份回执 sha 绑定 witness 字节；④ target 为包根相对 catalog 资产，脚本无时钟/网络/文件系统依赖；独立 cwd + 空 env 复跑 PASS/VIOLATION 不变。 |
| `scenarios/drafts/pi-bookmark-construction/w3-20261218/pb-wiring.scenario.json` | **KEEP** | ✅ | ✅ | ✅ | ✅ | ① rationale 点名地图 `pi-bookmark#1` 施工票 `#32` 注意力标尺运行时接线（32 债务销账 + 判读口径收口：work → fresh review → 串行合流+close → 整图审查）；真实 draft run 报告 `…/draft/pi-bookmark-construction--pb-wiring/8c89dde8…/99ea5f42…/20261218T050448230Z-da30702b/report.json` 为 PASS / 4 calls / 0 failed；`pi-bookmark#32` comment `14087` 记录评审 PASS、串行合流 HEAD `a79493f` 与 `GATE_EXIT=0`（46 files / 434 tests）；target 字节与 onedev 作者脚本 sha256 `99ea5f42…` 相符（= draft `target.sha256`）；② 固化前 exact-case digest `a6122969…`、target sha `99ea5f42…` 与其它 case 零碰撞，findings 0，reference 唯一；③ mutation witness 把 `#32` worker 任务书的判读链 `classifyRecall` 去掉（第 97 行），实跑 `VIOLATION` 且 failed set 精确等于 `["work-task-has-key-terms"]`（10 pass / 1 fail），两份回执 sha 绑定 witness 字节；④ target 为包根相对 catalog 资产，脚本无时钟/网络/文件系统依赖；独立 cwd + 空 env 复跑 PASS/VIOLATION 不变。 |

结论：3/3 KEEP → 真固化进 `scenarios/catalog/pi-bookmark-construction/`；无 DROP。草稿字节原样留在 `scenarios/drafts/pi-bookmark-construction/`（与 #135/#136/#140/#142/#143 样板一致）。

## Targets

| carrier | 包内资产 | sha256 | 作者路径（旧 gitea 路径已不存在；onedev 检出同字节） | 形状 |
| --- | --- | --- | --- | --- |
| `pb-construction` | `scenarios/catalog/pi-bookmark-construction/targets/pi-bookmark-construction.js` | `dad94dcd05a336b905d02ba0194b002e4a0a90e335caab295368c7cb2c5c4036` | `pi-bookmark/.pi/workflows/pi-bookmark-construction.js` | `expect.verdict = PASS`，37 checks / 44 launches |
| `pb-finish` | `scenarios/catalog/pi-bookmark-construction/targets/pi-bookmark-finish.js` | `17789b3a0685f669f01669cd352b76685fc52d307d806534b5e504da50df8e6c` | `pi-bookmark/.pi/workflows/pi-bookmark-finish.js` | `expect.verdict = PASS`，15 checks / 8 launches |
| `pb-wiring` | `scenarios/catalog/pi-bookmark-construction/targets/pi-bookmark-wiring.js` | `99ea5f42176c3bb1d168a3db9e4bb983644e03e7b04cb1a13adefa574e434ff6` | `pi-bookmark/.pi/workflows/pi-bookmark-wiring.js` | `expect.verdict = PASS`，11 checks / 4 launches |

`context.cwd` is pinned to `/mnt/tmp/wfsim-145-cwd` (the draft carried the retired
gitea author path; a caller `--cwd` still overrides it). `args.session.*` strings are
author-time task-brief text only and are never stat'ed by the targets.

## 见证与牙齿

| carrier | witness | witness 资产 / sha256 | 变异 | 点名失败判据 | 回执 | reviewRef |
| --- | --- | --- | --- | --- | --- | --- |
| `pb-construction` | `pi-bookmark-construction/witness-review-task-gate-leak`（`expect.verdict = VIOLATION`） | `…/targets/witness-review-task-gate-leak.js` / `7cc98c51c09205635d6321bfa53cc3c21c1b7b57a509b53954f1cc1c6d4d46ba` | 第 174 行 `reviewTask()` 的 `禁重跑全量门禁（build…` 改为 `禁重跑全量门禁 \`npm run gate\`（build…`（仅 reviewer 任务书多出被禁止重跑的门禁命令；全部 launch 轨迹/顺序/返回值不变） | `review-task-no-gate-rerun` | `teeth/pb-construction.json`、`teeth/witness-review-task-gate-leak.json` | `pi-bookmark#1` comment `14088` |
| `pb-finish` | `pi-bookmark-construction/witness-fix-brief-uses-old-name`（`expect.verdict = VIOLATION`） | `…/targets/witness-fix-brief-uses-old-name.js` / `964d2ed84267c69e55b990520a5c5ddce835f94eadbb774eb788d76a1ce90822` | 第 99 行 `fix28Task()` 的 `DUE_LIST_TITLE→DUE_BLOCK_TITLE` 改为 `DUE_LIST_TITLE→DUE_LIST_TITLE`（`#28` 修复任务书保留旧碰撞符号名；其余轨迹不变） | `fix-task-has-ruling` | `teeth/pb-finish.json`、`teeth/witness-fix-brief-uses-old-name.json` | `pi-bookmark#28` comment `14082` |
| `pb-wiring` | `pi-bookmark-construction/witness-work-brief-drops-recall-chain`（`expect.verdict = VIOLATION`） | `…/targets/witness-work-brief-drops-recall-chain.js` / `936a5a8b49606743664cc56c923129698b9b233fab2cbd066bd5cf1beac51674` | 第 97 行 `work32Task()` 的 `bookmark_recall 工具面判读 = classifyRecall 链` 改为 `bookmark_recall 工具面判读 = 旧判读链`（`#32` worker 任务书丢掉 `classifyRecall` 判读链；其余轨迹不变） | `work-task-has-key-terms` | `teeth/pb-wiring.json`、`teeth/witness-work-brief-drops-recall-chain.json` | `pi-bookmark#32` comment `14087` |

## 证据约定

- `witnesses/*.scenario.json`：与对应 carrier 共享 `source` / `context` / `args` /
  `results` / `checks` / `reviewRef`，只把目标换成变异后的 witness 资产，并把 `expect`
  改为 `VIOLATION` + 对应的单一 `failedChecks`；因此唯一红点就是该点名判据。
- `teeth/*.json`：每份 catalog 文档一条回执（`reference` / `caseName` /
  `witnessPath` / `witnessSha256` / `verdict` / `failedChecks` /
  `declaredFailedChecks` / `decisionRef`）。
- `test/scenario/catalog-legs.test.ts` 逐条核对回执是否由当前 witness 字节哈希而来，
  并用产品自身 `checkTeeth` 重跑已发布控制；`test/scenario/catalog-corpus-replay.test.ts`
  重放每个 catalog carrier 声明的 verdict 与 failed set；`src/catalog/command.ts` 的
  `catalog:index` / `catalog:check` 负责索引构建与摘要复核。
