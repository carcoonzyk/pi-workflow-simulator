# round-loop-gating-cases

## 价值

本目录把 `scenarios/drafts/` 根目录 18 份 `family=round-loop-gating` 的离线循环施工工作流草稿
按 `pi-workflow-simulator#127` 四判据（事故可溯 / 不重复 / 牙齿咬 / 非环境偶发）逐份 triage 后
真固化为 catalog 载体：每份补齐 catalog profile 三件（`source.kind=synthetic` + 源锚点、
`teeth.controls` + 对应见证回执、`reviewRef`），并逐份配一份单点突变见证与 receipt，
证明其断言确实会咬。目标脚本字节与 draft 的 `target.sha256` 逐字节一致，**0 处 re-anchor**。

- 地图与迁移授权：`pi-workflow-simulator#37`、`pi-workflow-simulator#127`、`pi-workflow-simulator#150`
- 固化样板：`pi-workflow-simulator#149`
- 源工单：`pi-inject#68`；`pi-bookmark#65`、`#66`、`#69/#70/#68`、`#71`、`#73`、`#78`、`#82`、`#83`
- 分族说明：既有 `round-loop-gating/` 被 R9–R13 census / incident ledger 固定为 14 份载体（#67/#81）；
  本批 18 份按宿主 2026-12-27 裁决独立成族 `round-loop-gating-cases`，不触碰旧族目录与既有台账。
- 证据与门禁：`npm run catalog:index && npm run catalog:check`；
  `test/scenario/catalog-corpus-replay.test.ts`（逐条重放期望）；
  `test/scenario/catalog-legs.test.ts`（牙齿指针 / 回执 / `checkTeeth` 重跑）；`test/guards/scenarios-layout.test.ts`

## 字节来源（targets/）

| 资产 | sha256 | 作者时刻字节来源 |
| --- | --- | --- |
| `inj-docs-loop.js` | `f469ff640d982932ee080e342d718505ac7da62c2f63250e14cbc9c88b3602be` | 宿主 `pi-inject/.pi/workflows/inj-docs-loop.js`（draft `inj-docs-clean-pass` / `inj-docs-fail-repair` 的 target.sha256） |
| `pb-65-due-loop.js` | `7dfe9d1afc5783e6be1f8ecc75486e16a4e30f656c9b63c9114030656c308c0b` | 宿主 `pi-bookmark/.pi/workflows/pb-65-due-loop.js`（draft `pb65-due-*`） |
| `pb-66-terms-loop.js` | `aaf552c99d35e96fbd91aebc476332edbb5239637d58322506e206a8be1b5f36` | 宿主 `pi-bookmark/.pi/workflows/pb-66-terms-loop.js`（draft `pb66-terms-*`） |
| `pb-69-70-68-loop.js` | `6e7258a236ba7e9f4ff66c6326e5d73bb88fdd68b3907f1b72fb7f5789f46494` | 宿主 `pi-bookmark/.pi/workflows/pb-69-70-68-loop.js`（draft `pb69-70-68-*`） |
| `pb-71-docfence-loop.js` | `45985546203e69fd7b78f518ee3a8fa561e90e162b8801b118e44cad083d8dba` | 宿主 `pi-bookmark/.pi/workflows/pb-71-docfence-loop.js`（draft `pb71-docfence-*`） |
| `pb-73-context-loop.js` | `6692694fcb70f4435d2dff5cddf71e4452563f52b3dbb90125f416d05c9bc28f` | 宿主 `pi-bookmark/.pi/workflows/pb-73-context-loop.js`（draft `pb73-context-*`） |
| `pb-78-initgate-loop.js` | `54c14736a0d353c98f1db63ecb69cfa2c41a72e175cd8d62df0e3cc49fe0a6db` | 宿主 `pi-bookmark/.pi/workflows/pb-78-initgate-loop.js`（draft `pb78-initgate-*`） |
| `pb-82-doc-loop.js` | `02cd996911c519e92d7836021f337b7e954eca8b444e3b1620057b2869966955` | 宿主 `pi-bookmark/.pi/workflows/pb-82-doc-loop.js`（draft `pb82-doc-*`） |
| `pb-83-badge-loop.js` | `0c95d3ea404e4f89a4f6c548b691312132e44ebfb3bd98e3200c921810fe9710` | 宿主 `pi-bookmark/.pi/workflows/pb-83-badge-loop.js`（draft `pb83-badge-*`） |

所有载体 `context.cwd` 统一固定为 `/mnt/tmp/wfsim-150-cwd`（内含 `.pi/agents/{worker,reviewer,oracle,merger,delegate}.md`），
避免公开树脱敏重写 scenario 字节后与牙齿回执失配；draft 的 `args.laneCwd` 保留原文字符串，仅作任务文本素材，不访问文件系统。

## 逐份 triage（#127 闸门：四判据）

| draft | catalog 载体 | 判定 | 事故可溯 | 不重复 | 牙齿咬 | 非环境偶发 | 源锚点 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `inj-docs-clean-pass` | `inj-docs-pb68-clean-pass` | KEEP | ✅ pi-inject#68 实跑 bfc78aa9 首轮 PASS | ✅ 唯一 digest / target sha | ✅ `witness-inj-docs-clean-ticket-dropped` → `impl-brief-pins-ticket` | ✅ 独立 cwd/home/空 env 复跑 PASS | pi-inject#68 评论 14270/14271 |
| `inj-docs-fail-repair` | `inj-docs-pb68-fail-repair-pass` | KEEP | ✅ pi-inject#68 钉死脚本的 repair 分支（预仿真合成；源票记录 sister clean 实跑） | ✅ 唯一 digest / target sha | ✅ `witness-inj-docs-repair-defects-dropped` → `repair-carries-reviewer-defects` | ✅ 独立 cwd/home/空 env 复跑 PASS | pi-inject#68 评论 14270/14271 |
| `pb65-due-clean-pass` | `pb65-due-clean-pass` | KEEP | ✅ pi-bookmark#65 实跑 17f129d3 首轮 PASS | ✅ 唯一 digest / target sha | ✅ `witness-pb65-due-clean-brief-dropped` → `impl-brief-pins-ticket` | ✅ 独立 cwd/home/空 env 复跑 PASS | pi-bookmark#65 评论 14272/14274 |
| `pb65-due-fail-repair` | `pb65-due-fail-repair-pass` | KEEP | ✅ pi-bookmark#65 钉死脚本的 repair 分支（预仿真合成；源票记录 sister clean 实跑） | ✅ 唯一 digest / target sha | ✅ `witness-pb65-due-repair-defects-dropped` → `repair-carries-reviewer-defects` | ✅ 独立 cwd/home/空 env 复跑 PASS | pi-bookmark#65 评论 14272/14274 |
| `pb66-terms-clean-pass` | `pb66-terms-clean-pass` | KEEP | ✅ pi-bookmark#66 钉死脚本的 clean 分支（预仿真合成；实跑为 FAIL→repair） | ✅ 唯一 digest / target sha | ✅ `witness-pb66-terms-clean-brief-dropped` → `impl-brief-pins-ticket` | ✅ 独立 cwd/home/空 env 复跑 PASS | pi-bookmark#66 评论 14277/14283 |
| `pb66-terms-fail-repair` | `pb66-terms-fail-repair-pass` | KEEP | ✅ pi-bookmark#66 实跑 9ad19c7f FAIL→repair→PASS（roundsUsed=1） | ✅ 唯一 digest / target sha | ✅ `witness-pb66-terms-repair-defects-dropped` → `repair-carries-reviewer-defects` | ✅ 独立 cwd/home/空 env 复跑 PASS | pi-bookmark#66 评论 14277/14283 |
| `pb69-70-68-clean-pass` | `pb69-70-68-clean-pass` | KEEP | ✅ pi-bookmark#69/#70/#68 实跑 c0357c8b 首轮 PASS | ✅ 唯一 digest / target sha | ✅ `witness-pb69-clean-brief-dropped` → `impl-brief-pins-tickets` | ✅ 独立 cwd/home/空 env 复跑 PASS | pi-bookmark#69 评论 14284/14285 |
| `pb69-70-68-fail-repair` | `pb69-70-68-fail-repair-pass` | KEEP | ✅ pi-bookmark#69 钉死脚本的 repair 分支（预仿真合成；源票记录 sister clean 实跑） | ✅ 唯一 digest / target sha | ✅ `witness-pb69-repair-defects-dropped` → `repair-carries-reviewer-defects` | ✅ 独立 cwd/home/空 env 复跑 PASS | pi-bookmark#69 评论 14284/14285 |
| `pb71-docfence-clean-pass` | `pb71-docfence-clean-pass` | KEEP | ✅ pi-bookmark#71 实跑 4d50a342 首轮 PASS | ✅ 唯一 digest / target sha | ✅ `witness-pb71-docfence-clean-brief-dropped` → `impl-brief-pins-ticket` | ✅ 独立 cwd/home/空 env 复跑 PASS | pi-bookmark#71 评论 14289/14290 |
| `pb71-docfence-fail-repair` | `pb71-docfence-fail-repair-pass` | KEEP | ✅ pi-bookmark#71 钉死脚本的 repair 分支（预仿真合成；源票记录 sister clean 实跑） | ✅ 唯一 digest / target sha | ✅ `witness-pb71-docfence-repair-defects-dropped` → `repair-carries-reviewer-defects` | ✅ 独立 cwd/home/空 env 复跑 PASS | pi-bookmark#71 评论 14289/14290 |
| `pb73-context-clean-pass` | `pb73-context-clean-pass` | KEEP | ✅ pi-bookmark#73 实跑 3e0c236e 首轮 PASS | ✅ 唯一 digest / target sha | ✅ `witness-pb73-context-clean-brief-dropped` → `impl-brief-pins-ticket` | ✅ 独立 cwd/home/空 env 复跑 PASS | pi-bookmark#73 评论 14292/14294 |
| `pb73-context-fail-repair` | `pb73-context-fail-repair-pass` | KEEP | ✅ pi-bookmark#73 钉死脚本的 repair 分支（预仿真合成；源票记录 sister clean 实跑） | ✅ 唯一 digest / target sha | ✅ `witness-pb73-context-repair-defects-dropped` → `repair-carries-reviewer-defects` | ✅ 独立 cwd/home/空 env 复跑 PASS | pi-bookmark#73 评论 14292/14294 |
| `pb78-initgate-clean-pass` | `pb78-initgate-clean-pass` | KEEP | ✅ pi-bookmark#78 三子票首轮 review PASS（收工评论 14315） | ✅ 唯一 digest / target sha | ✅ `witness-pb78-initgate-clean-brief-dropped` → `impl-c-brief-pins-w5` | ✅ 独立 cwd/home/空 env 复跑 PASS | pi-bookmark#78 评论 14307/14315 |
| `pb78-initgate-fail-repair` | `pb78-initgate-fail-repair-pass` | KEEP | ✅ pi-bookmark#78 钉死脚本的 C 段 repair 分支（预仿真合成；源票记录首轮全 PASS） | ✅ 唯一 digest / target sha | ✅ `witness-pb78-initgate-repair-defects-dropped` → `repair-carries-reviewer-defects` | ✅ 独立 cwd/home/空 env 复跑 PASS | pi-bookmark#78 评论 14307/14315 |
| `pb82-doc-clean-pass` | `pb82-doc-clean-pass` | KEEP | ✅ pi-bookmark#82 实跑 reviewer PASS + merge（评论 14320/14321） | ✅ 唯一 digest / target sha | ✅ `witness-pb82-doc-clean-brief-dropped` → `impl-brief-pins-ticket` | ✅ 独立 cwd/home/空 env 复跑 PASS | pi-bookmark#82 评论 14318/14321 |
| `pb82-doc-fail-repair` | `pb82-doc-fail-repair-pass` | KEEP | ✅ pi-bookmark#82 钉死脚本的 repair 分支（预仿真合成；源票记录 clean PASS） | ✅ 唯一 digest / target sha | ✅ `witness-pb82-doc-repair-defects-dropped` → `repair-carries-reviewer-defects` | ✅ 独立 cwd/home/空 env 复跑 PASS | pi-bookmark#82 评论 14318/14321 |
| `pb83-badge-clean-pass` | `pb83-badge-clean-pass` | KEEP | ✅ pi-bookmark#83 实跑 reviewer PASS + merge（评论 14323/14324） | ✅ 唯一 digest / target sha | ✅ `witness-pb83-badge-clean-brief-dropped` → `impl-brief-pins-ticket` | ✅ 独立 cwd/home/空 env 复跑 PASS | pi-bookmark#83 评论 14322/14324 |
| `pb83-badge-fail-repair` | `pb83-badge-fail-repair-pass` | KEEP | ✅ pi-bookmark#83 钉死脚本的 repair 分支（预仿真合成；源票记录 clean PASS） | ✅ 唯一 digest / target sha | ✅ `witness-pb83-badge-repair-defects-dropped` → `repair-carries-reviewer-defects` | ✅ 独立 cwd/home/空 env 复跑 PASS | pi-bookmark#83 评论 14322/14324 |

18 份均无 exact case digest / target sha 重复；9 份兄弟分支为预仿真合成期望（未在源票实跑中观测），
在 `source.rationale` 中逐条显式标注为 synthetic branch，不作缺陷复现或交付质量裁决。
所有 source rationale 只引用已核对的源票评论号与 run id；expectation 表只覆盖启动序列、任务契约文本与聚合结果。

## 变异见证与牙齿回执

每份载体一份 witness（`witnesses/`），其 `target` 是载体目标脚本的单点突变副本（`targets/`）；
每份载体与 witness 各一条回执（`teeth/*.json`），`witnessSha256` 按当前 witness scenario 字节计算，
`failedChecks` / `declaredFailedChecks` 一致且为排序后的实测失败集（单元素），`decisionRef` 指向该份来源票。

| 载体 | 见证 | 突变点 | 实测 failedChecks |
| --- | --- | --- | --- |
| `inj-docs-pb68-clean-pass` | `witness-inj-docs-clean-ticket-dropped` | impl 任务文本 `README` → `readme` | `impl-brief-pins-ticket` |
| `inj-docs-pb68-fail-repair-pass` | `witness-inj-docs-repair-defects-dropped` | repair 任务不再携带 reviewer 缺陷原文 | `repair-carries-reviewer-defects` |
| `pb65-due-clean-pass` | `witness-pb65-due-clean-brief-dropped` | impl 任务文本 `本轮已降级` → `本轮未降级` | `impl-brief-pins-ticket` |
| `pb65-due-fail-repair-pass` | `witness-pb65-due-repair-defects-dropped` | repair 任务不再携带 reviewer 缺陷原文 | `repair-carries-reviewer-defects` |
| `pb66-terms-clean-pass` | `witness-pb66-terms-clean-brief-dropped` | impl 任务文本 `HANDOFF_NOT_PENDING` → `HANDOFF_PENDING_X` | `impl-brief-pins-ticket` |
| `pb66-terms-fail-repair-pass` | `witness-pb66-terms-repair-defects-dropped` | repair 任务不再携带 reviewer 缺陷原文 | `repair-carries-reviewer-defects` |
| `pb69-70-68-clean-pass` | `witness-pb69-clean-brief-dropped` | impl 任务文本 `A3-b` → `A3-x` | `impl-brief-pins-tickets` |
| `pb69-70-68-fail-repair-pass` | `witness-pb69-repair-defects-dropped` | repair 任务不再携带 reviewer 缺陷原文 | `repair-carries-reviewer-defects` |
| `pb71-docfence-clean-pass` | `witness-pb71-docfence-clean-brief-dropped` | impl 任务文本 `注入面（8 块` → `注入面（6 块` | `impl-brief-pins-ticket` |
| `pb71-docfence-fail-repair-pass` | `witness-pb71-docfence-repair-defects-dropped` | repair 任务不再携带 reviewer 缺陷原文 | `repair-carries-reviewer-defects` |
| `pb73-context-clean-pass` | `witness-pb73-context-clean-brief-dropped` | impl 任务文本 `waterline_hard` → `waterline_HARD` | `impl-brief-pins-ticket` |
| `pb73-context-fail-repair-pass` | `witness-pb73-context-repair-defects-dropped` | repair 任务不再携带 reviewer 缺陷原文 | `repair-carries-reviewer-defects` |
| `pb78-initgate-clean-pass` | `witness-pb78-initgate-clean-brief-dropped` | impl 任务文本 `browser_wait_for_load` → `browser_wait_x` | `impl-c-brief-pins-w5` |
| `pb78-initgate-fail-repair-pass` | `witness-pb78-initgate-repair-defects-dropped` | repair 任务不再携带 reviewer 原文 | `repair-carries-reviewer-defects` |
| `pb82-doc-clean-pass` | `witness-pb82-doc-clean-brief-dropped` | impl 任务文本 `逐字` → `逐句` | `impl-brief-pins-ticket` |
| `pb82-doc-fail-repair-pass` | `witness-pb82-doc-repair-defects-dropped` | repair 任务不再携带 reviewer 缺陷原文 | `repair-carries-reviewer-defects` |
| `pb83-badge-clean-pass` | `witness-pb83-badge-clean-brief-dropped` | impl 任务文本 `TIER_BADGE_GLYPHS` → `TIER_BADGE_GLYPHX` | `impl-brief-pins-ticket` |
| `pb83-badge-fail-repair-pass` | `witness-pb83-badge-repair-defects-dropped` | repair 任务不再携带 reviewer 缺陷原文 | `repair-carries-reviewer-defects` |

回执与见证的对应关系、指针、哈希与失败集由 `test/scenario/catalog-legs.test.ts` 逐条校验；
`checkTeeth` 会真实重跑每条 control（36 条），全部 `VIOLATION` 且失败集精确相等。
