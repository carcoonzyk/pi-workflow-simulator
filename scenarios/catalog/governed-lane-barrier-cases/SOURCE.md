# governed-lane-barrier-cases

## 价值

本目录把 `scenarios/drafts/` 根目录 28 份 `meta.family=governed-lane-barrier` 的离线施工工作流草稿
按 `pi-workflow-simulator#127` 四判据（事故可溯 / 不重复 / 牙齿咬 / 非环境偶发）逐份 triage 后
真固化为 catalog 载体：每份补齐 catalog profile 三件（`source.kind=synthetic` + 源锚点、
`teeth.controls` + 对应变异见证与回执、`reviewRef`），并逐份配一份单点突变见证与 receipt，
证明其断言确实会咬。目标脚本字节与 draft 的 `target.sha256` 逐字节一致，**0 处 re-anchor**。

- 地图与迁移授权：`pi-workflow-simulator#37`、`pi-workflow-simulator#127`、`pi-workflow-simulator#151`
- 参考样板：`pi-workflow-simulator#150`（`round-loop-gating-cases/`）
- 分族说明：既有 `governed-lane-barrier/` 被 R9–R13 census 与 incident ledger 固定为 24 份历史载体；
  本批 28 份按宿主 2026-12-27 裁决 B（#150 评论 14712 同原则）独立成族 `governed-lane-barrier-cases`，
  不触碰旧族目录、两个 census 测试与 `docs/incidents/entries/carriers.ts`。
- 源票：`pi-clock#1/#29/#30/#31/#32/#33/#34/#35/#36`、`pi-bookmark#42/#46/#47/#48/#49/#50/#51/#84/#85`、
  `pi-inject#64/#65/#69`、`pi-app-drawer#115/#116`、`pi-lens#36`。
- 证据与门禁：`npm run catalog:index && npm run catalog:check`；
  `test/scenario/catalog-corpus-replay.test.ts`（逐条重放期望）；
  `test/scenario/catalog-legs.test.ts`（牙齿指针 / 回执 / `checkTeeth` 重跑）；
  `test/guards/scenarios-layout.test.ts`（target 仅存在于 catalog targets 且被同族文档钉死）。

## 字节来源（targets/）

| 资产 | sha256 | 作者时刻字节来源 | 引用的载体 |
| --- | --- | --- | --- |
| `g1-downstream-tickets.js` | `4d73a83010611472841d9dc975a6e4037f645d5884e42cd9f5ebd522140b74f9` | 宿主 `pi-inject/.pi/workflows/g1-downstream-tickets.js`（draft `g1-downstream-tickets` 的 target.sha256；保留作者时刻字节，含原始 cwd 字符串） | g1-downstream-tickets |
| `g1-drop-leafguard.js` | `dc9f248ffba9fc405e94781285504fc60080d79051619decf254041e7fb50c4e` | 宿主对应插件 `.pi/workflows/g1-drop-leafguard.js`（draft 的 target.sha256） | g1-drop-leafguard-loop |
| `g1-fix-clock-c3.js` | `c8c9041019c6fad2ef6d1e2c78a3432fe86ca2fb865f32477093052bb749062e` | 宿主对应插件 `.pi/workflows/g1-fix-clock-c3.js`（draft 的 target.sha256） | g1-fix-clock-c3-loop |
| `g1-fix-clock.js` | `8cd16d38692dd80b35a26bfcc929157aafdfb8e17df67ec924964da42c47a5c8` | 宿主对应插件 `.pi/workflows/g1-fix-clock.js`（draft 的 target.sha256） | g1-fix-clock-loop |
| `g1-fix-drawer.js` | `c644e3105585777ac3c32a24b6cb42bf661d5e28de0230df32232b820a3efb39` | 宿主对应插件 `.pi/workflows/g1-fix-drawer.js`（draft 的 target.sha256） | g1-fix-drawer-loop |
| `g1-fix-lag.js` | `45ddb611a381b4d3a3cbbf8b150bf05407646796d74c8499f22ed9a684674e0a` | 宿主对应插件 `.pi/workflows/g1-fix-lag.js`（draft 的 target.sha256） | g1-fix-lag-loop |
| `g1-fix-lens.js` | `da73e376aa6295b839779613e441a5ee925a36543310f2fdb5e1a180e24d5bc9` | 宿主对应插件 `.pi/workflows/g1-fix-lens.js`（draft 的 target.sha256） | g1-fix-lens-loop |
| `g1-lane-bookmark.js` | `e6bcda896e85c9b5f8f708f18d7f749a287d5c5cd74404eabb36104e633b042c` | 宿主对应插件 `.pi/workflows/g1-lane-bookmark.js`（draft 的 target.sha256） | g1-bookmark-loop |
| `g1-lane-clock.js` | `ed4ed6ebe276cfebfc3b10a29b69abe4cd7e2d319f9dbd517863f995ab579213` | 宿主对应插件 `.pi/workflows/g1-lane-clock.js`（draft 的 target.sha256） | g1-clock-loop |
| `g1-lane-drawer.js` | `cbfd5544fcaaf8f0c1b8cd48048abc64e10124fd8d4c2995ab5ce27e4b82a73b` | 宿主对应插件 `.pi/workflows/g1-lane-drawer.js`（draft 的 target.sha256） | g1-drawer-loop |
| `g1-lane-lens.js` | `4cf06d221d35bf6216fda0e9ba59a5e67a50b2b6db15bd65bf25649874c9da2e` | 宿主对应插件 `.pi/workflows/g1-lane-lens.js`（draft 的 target.sha256） | g1-lens-loop |
| `g1-lane-platform.js` | `40a6cb759213212bac2324b1db13dc981799e84a995cb416f56bfd69fad40cbf` | 宿主对应插件 `.pi/workflows/g1-lane-platform.js`（draft 的 target.sha256） | g1-platform-loop |
| `inj-construct.js` | `5b4cdee20b810ef5ddb9e98e51567c1734bdf27c02a883e9bc44f26077059086` | 宿主对应插件 `.pi/workflows/inj-construct.js`（draft 的 target.sha256） | pi-inject-64、pi-inject-65 |
| `pb-construct.js` | `5b4cdee20b810ef5ddb9e98e51567c1734bdf27c02a883e9bc44f26077059086` | 宿主对应插件 `.pi/workflows/pb-construct.js`（draft 的 target.sha256） | pb-46-w1、pb-47-w1、pb-48-w1、pb-49-w1、pb-50-w1、pb-51-w1、pi-bookmark-42 |
| `pi-clock-construct.js` | `5b4cdee20b810ef5ddb9e98e51567c1734bdf27c02a883e9bc44f26077059086` | 宿主对应插件 `.pi/workflows/pi-clock-construct.js`（draft 的 target.sha256） | clk-33-w1、pi-clock-29、pi-clock-30、pi-clock-31、pi-clock-32、pi-clock-construct-w0、pi-clock-followup-w1 |

`context.cwd` 与 `args.session.repoCwd` 统一为 `/mnt/tmp/wfsim-151-cwd`，避免公开树脱敏重写 scenario 字节后
与牙齿回执失配；`args.lanes[].cwd` 保留原文（`/mnt/tmp/lanes/**`，仅作任务文本素材，不访问文件系统）。
目标脚本字节本身保持 draft 钉死的 sha256 不变。

## 逐份 triage（#127 闸门：四判据）

28 份全部 KEEP、0 份 DROP：每份 `source` 都锚到真实源票评论记录，
与 catalog 已有 272 个 case 无 exact case digest 重复、无 target sha 重复，且 28 份彼此 digest 互异；
每份有一份单点突变见证与 receipt 实测咬住声明的唯一 check；在独立 cwd/home/空 env 下逐份复跑 PASS。

| draft | catalog 载体 | 判定 | 事故可溯 | 不重复 | 牙齿咬 | 非环境偶发 | 源锚点 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `clk-33-w1` | `clk-33-w1` | KEEP | ✅ pi-clock#33 实跑/合流记录 | ✅ 唯一 digest / target sha | ✅ `witness-clk-33-w1` → `worker-task-reads-ticket` | ✅ 独立 cwd/home/空 env 复跑 PASS | pi-clock#33 评论 14216/14219 |
| `g1-bookmark` | `g1-bookmark-loop` | KEEP | ✅ pi-bookmark#84 实跑/合流记录 | ✅ 唯一 digest / target sha | ✅ `witness-g1-bookmark-loop` → `worker-reads-ticket` | ✅ 独立 cwd/home/空 env 复跑 PASS | pi-bookmark#84 评论 14330/14346 |
| `g1-clock` | `g1-clock-loop` | KEEP | ✅ pi-clock#34 实跑/合流记录 | ✅ 唯一 digest / target sha | ✅ `witness-g1-clock-loop` → `worker-reads-ticket` | ✅ 独立 cwd/home/空 env 复跑 PASS | pi-clock#34 评论 14345 |
| `g1-downstream-tickets` | `g1-downstream-tickets` | KEEP | ✅ pi-inject#69 实跑/合流记录 | ✅ 唯一 digest / target sha | ✅ `witness-g1-downstream-tickets` → `task-lens-bridge` | ✅ 独立 cwd/home/空 env 复跑 PASS | pi-inject#69 评论 14325/14326 |
| `g1-drawer` | `g1-drawer-loop` | KEEP | ✅ pi-app-drawer#115 实跑/合流记录 | ✅ 唯一 digest / target sha | ✅ `witness-g1-drawer-loop` → `worker-reads-ticket` | ✅ 独立 cwd/home/空 env 复跑 PASS | pi-app-drawer#115 评论 14334/14348 |
| `g1-drop-leafguard` | `g1-drop-leafguard-loop` | KEEP | ✅ pi-app-drawer#116 实跑/合流记录 | ✅ 唯一 digest / target sha | ✅ `witness-g1-drop-leafguard-loop` → `worker-reads-ticket` | ✅ 独立 cwd/home/空 env 复跑 PASS | pi-app-drawer#116 评论 14351 |
| `g1-fix-clock-c3` | `g1-fix-clock-c3-loop` | KEEP | ✅ pi-clock#36 实跑/合流记录 | ✅ 唯一 digest / target sha | ✅ `witness-g1-fix-clock-c3-loop` → `worker-reads-ticket` | ✅ 独立 cwd/home/空 env 复跑 PASS | pi-clock#36 评论 14354/14355 |
| `g1-fix-clock` | `g1-fix-clock-loop` | KEEP | ✅ pi-clock#35 实跑/合流记录 | ✅ 唯一 digest / target sha | ✅ `witness-g1-fix-clock-loop` → `worker-reads-ticket` | ✅ 独立 cwd/home/空 env 复跑 PASS | pi-clock#35 评论 14349 |
| `g1-fix-drawer` | `g1-fix-drawer-loop` | KEEP | ✅ pi-app-drawer#115 实跑/合流记录 | ✅ 唯一 digest / target sha | ✅ `witness-g1-fix-drawer-loop` → `worker-reads-ticket` | ✅ 独立 cwd/home/空 env 复跑 PASS | pi-app-drawer#115 评论 14348 |
| `g1-fix-lag` | `g1-fix-lag-loop` | KEEP | ✅ pi-bookmark#85 实跑/合流记录 | ✅ 唯一 digest / target sha | ✅ `witness-g1-fix-lag-loop` → `worker-reads-ticket` | ✅ 独立 cwd/home/空 env 复跑 PASS | pi-bookmark#85 评论 14350 |
| `g1-fix-lens` | `g1-fix-lens-loop` | KEEP | ✅ pi-lens#36 实跑/合流记录 | ✅ 唯一 digest / target sha | ✅ `witness-g1-fix-lens-loop` → `worker-reads-ticket` | ✅ 独立 cwd/home/空 env 复跑 PASS | pi-lens#36 评论 14347 |
| `g1-lens` | `g1-lens-loop` | KEEP | ✅ pi-lens#36 实跑/合流记录 | ✅ 唯一 digest / target sha | ✅ `witness-g1-lens-loop` → `worker-reads-ticket` | ✅ 独立 cwd/home/空 env 复跑 PASS | pi-lens#36 评论 14331/14347 |
| `g1-platform` | `g1-platform-loop` | KEEP | ✅ pi-inject#69 实跑/合流记录 | ✅ 唯一 digest / target sha | ✅ `witness-g1-platform-loop` → `worker-reads-ticket` | ✅ 独立 cwd/home/空 env 复跑 PASS | pi-inject#69 评论 14325/14333/14353 |
| `pb-46-w1` | `pb-46-w1` | KEEP | ✅ pi-bookmark#46 实跑/合流记录 | ✅ 唯一 digest / target sha | ✅ `witness-pb-46-w1` → `worker-task-reads-ticket` | ✅ 独立 cwd/home/空 env 复跑 PASS | pi-bookmark#46 评论 14204/14207 |
| `pb-47-w1` | `pb-47-w1` | KEEP | ✅ pi-bookmark#47 实跑/合流记录 | ✅ 唯一 digest / target sha | ✅ `witness-pb-47-w1` → `worker-task-reads-ticket` | ✅ 独立 cwd/home/空 env 复跑 PASS | pi-bookmark#47 评论 14208 |
| `pb-48-w1` | `pb-48-w1` | KEEP | ✅ pi-bookmark#48 实跑/合流记录 | ✅ 唯一 digest / target sha | ✅ `witness-pb-48-w1` → `worker-task-reads-ticket` | ✅ 独立 cwd/home/空 env 复跑 PASS | pi-bookmark#48 评论 14209 |
| `pb-49-w1` | `pb-49-w1` | KEEP | ✅ pi-bookmark#49 实跑/合流记录 | ✅ 唯一 digest / target sha | ✅ `witness-pb-49-w1` → `worker-task-reads-ticket` | ✅ 独立 cwd/home/空 env 复跑 PASS | pi-bookmark#49 评论 14210/14211/14212 |
| `pb-50-w1` | `pb-50-w1` | KEEP | ✅ pi-bookmark#50 实跑/合流记录 | ✅ 唯一 digest / target sha | ✅ `witness-pb-50-w1` → `worker-task-reads-ticket` | ✅ 独立 cwd/home/空 env 复跑 PASS | pi-bookmark#50 评论 14213 |
| `pb-51-w1` | `pb-51-w1` | KEEP | ✅ pi-bookmark#51 实跑/合流记录 | ✅ 唯一 digest / target sha | ✅ `witness-pb-51-w1` → `worker-task-reads-ticket` | ✅ 独立 cwd/home/空 env 复跑 PASS | pi-bookmark#51 评论 14218 |
| `pi-bookmark-42` | `pi-bookmark-42` | KEEP | ✅ pi-bookmark#42 实跑/合流记录 | ✅ 唯一 digest / target sha | ✅ `witness-pi-bookmark-42` → `worker-task-reads-ticket` | ✅ 独立 cwd/home/空 env 复跑 PASS | pi-bookmark#42 评论 14173/14177 |
| `pi-clock-29` | `pi-clock-29` | KEEP | ✅ pi-clock#29 实跑/合流记录 | ✅ 唯一 digest / target sha | ✅ `witness-pi-clock-29` → `worker-task-reads-ticket` | ✅ 独立 cwd/home/空 env 复跑 PASS | pi-clock#29 评论 14180/14184 |
| `pi-clock-30` | `pi-clock-30` | KEEP | ✅ pi-clock#30 实跑/合流记录 | ✅ 唯一 digest / target sha | ✅ `witness-pi-clock-30` → `worker-task-reads-ticket` | ✅ 独立 cwd/home/空 env 复跑 PASS | pi-clock#30 评论 14186/14190 |
| `pi-clock-31` | `pi-clock-31` | KEEP | ✅ pi-clock#31 实跑/合流记录 | ✅ 唯一 digest / target sha | ✅ `witness-pi-clock-31` → `worker-task-reads-ticket` | ✅ 独立 cwd/home/空 env 复跑 PASS | pi-clock#31 评论 14191/14192 |
| `pi-clock-32` | `pi-clock-32` | KEEP | ✅ pi-clock#32 实跑/合流记录 | ✅ 唯一 digest / target sha | ✅ `witness-pi-clock-32` → `worker-task-reads-ticket` | ✅ 独立 cwd/home/空 env 复跑 PASS | pi-clock#32 评论 14193/14194 |
| `pi-clock-construct-w0` | `pi-clock-construct-w0` | KEEP | ✅ pi-clock#1 实跑/合流记录 | ✅ 唯一 digest / target sha | ✅ `witness-pi-clock-construct-w0` → `worker-task-reads-ticket` | ✅ 独立 cwd/home/空 env 复跑 PASS | pi-clock#1 评论 14148/14150 |
| `pi-clock-followup-w1` | `pi-clock-followup-w1` | KEEP | ✅ pi-clock#1 实跑/合流记录 | ✅ 唯一 digest / target sha | ✅ `witness-pi-clock-followup-w1` → `worker-task-reads-ticket` | ✅ 独立 cwd/home/空 env 复跑 PASS | pi-clock#1 评论 14159 |
| `pi-inject-64` | `pi-inject-64` | KEEP | ✅ pi-inject#64 实跑/合流记录 | ✅ 唯一 digest / target sha | ✅ `witness-pi-inject-64` → `worker-task-reads-ticket` | ✅ 独立 cwd/home/空 env 复跑 PASS | pi-inject#64 评论 14181/14185 |
| `pi-inject-65` | `pi-inject-65` | KEEP | ✅ pi-inject#65 实跑/合流记录 | ✅ 唯一 digest / target sha | ✅ `witness-pi-inject-65` → `worker-task-reads-ticket` | ✅ 独立 cwd/home/空 env 复跑 PASS | pi-inject#65 评论 14187/14188/14189 |

## 变异见证与牙齿回执

每份载体一份 witness（`witnesses/`），其 `target` 是载体目标脚本的单点突变副本（`targets/witness-*.js`）；
每份载体与 witness 各一条回执（`teeth/*.json`），`witnessSha256` 按当前 witness scenario 字节计算，
`failedChecks` / `declaredFailedChecks` 一致且为排序后的实测失败集（单元素），`decisionRef` 指向该份来源票。

| 载体 | 见证 | 突变点 | 实测 failedChecks |
| --- | --- | --- | --- |
| `clk-33-w1` | `witness-clk-33-w1` | lane task brief replaced by the lane key | `worker-task-reads-ticket` |
| `g1-bookmark-loop` | `witness-g1-bookmark-loop` | first worker-task onedev_issue token renamed | `worker-reads-ticket` |
| `g1-clock-loop` | `witness-g1-clock-loop` | first worker-task onedev_issue token renamed | `worker-reads-ticket` |
| `g1-downstream-tickets` | `witness-g1-downstream-tickets` | g1-lens task no longer names pi-lens | `task-lens-bridge` |
| `g1-drawer-loop` | `witness-g1-drawer-loop` | first worker-task onedev_issue token renamed | `worker-reads-ticket` |
| `g1-drop-leafguard-loop` | `witness-g1-drop-leafguard-loop` | first worker-task onedev_issue token renamed | `worker-reads-ticket` |
| `g1-fix-clock-c3-loop` | `witness-g1-fix-clock-c3-loop` | first worker-task onedev_issue token renamed | `worker-reads-ticket` |
| `g1-fix-clock-loop` | `witness-g1-fix-clock-loop` | first worker-task onedev_issue token renamed | `worker-reads-ticket` |
| `g1-fix-drawer-loop` | `witness-g1-fix-drawer-loop` | first worker-task onedev_issue token renamed | `worker-reads-ticket` |
| `g1-fix-lag-loop` | `witness-g1-fix-lag-loop` | first worker-task onedev_issue token renamed | `worker-reads-ticket` |
| `g1-fix-lens-loop` | `witness-g1-fix-lens-loop` | first worker-task onedev_issue token renamed | `worker-reads-ticket` |
| `g1-lens-loop` | `witness-g1-lens-loop` | first worker-task onedev_issue token renamed | `worker-reads-ticket` |
| `g1-platform-loop` | `witness-g1-platform-loop` | first worker-task onedev_issue token renamed | `worker-reads-ticket` |
| `pb-46-w1` | `witness-pb-46-w1` | lane task brief replaced by the lane key | `worker-task-reads-ticket` |
| `pb-47-w1` | `witness-pb-47-w1` | lane task brief replaced by the lane key | `worker-task-reads-ticket` |
| `pb-48-w1` | `witness-pb-48-w1` | lane task brief replaced by the lane key | `worker-task-reads-ticket` |
| `pb-49-w1` | `witness-pb-49-w1` | lane task brief replaced by the lane key | `worker-task-reads-ticket` |
| `pb-50-w1` | `witness-pb-50-w1` | lane task brief replaced by the lane key | `worker-task-reads-ticket` |
| `pb-51-w1` | `witness-pb-51-w1` | lane task brief replaced by the lane key | `worker-task-reads-ticket` |
| `pi-bookmark-42` | `witness-pi-bookmark-42` | lane task brief replaced by the lane key | `worker-task-reads-ticket` |
| `pi-clock-29` | `witness-pi-clock-29` | lane task brief replaced by the lane key | `worker-task-reads-ticket` |
| `pi-clock-30` | `witness-pi-clock-30` | lane task brief replaced by the lane key | `worker-task-reads-ticket` |
| `pi-clock-31` | `witness-pi-clock-31` | lane task brief replaced by the lane key | `worker-task-reads-ticket` |
| `pi-clock-32` | `witness-pi-clock-32` | lane task brief replaced by the lane key | `worker-task-reads-ticket` |
| `pi-clock-construct-w0` | `witness-pi-clock-construct-w0` | lane task brief replaced by the lane key | `worker-task-reads-ticket` |
| `pi-clock-followup-w1` | `witness-pi-clock-followup-w1` | lane task brief replaced by the lane key | `worker-task-reads-ticket` |
| `pi-inject-64` | `witness-pi-inject-64` | lane task brief replaced by the lane key | `worker-task-reads-ticket` |
| `pi-inject-65` | `witness-pi-inject-65` | lane task brief replaced by the lane key | `worker-task-reads-ticket` |

回执与见证的对应关系、指针、哈希与失败集由 `test/scenario/catalog-legs.test.ts` 逐条校验；
`checkTeeth` 会真实重跑每条 control（28 载体 + 28 witness = 56 条），全部 `VIOLATION` 且失败集精确相等。

## 边界

- 28 份均为 `source.kind=synthetic` 的回放（authored replay），results 表是 PASS 分支的作者化期望，
  不是缺陷复现，也不构成对交付质量的裁决；expectation 表只覆盖启动序列、任务契约文本与聚合结果。
- 本批不触碰既有 `governed-lane-barrier/`、`round-loop-gating/` 族与任何 census/ledger 表。
- `source.rationale` 与 `reviewRef` 只引用已核对的源票评论号与合流/评审记录。
