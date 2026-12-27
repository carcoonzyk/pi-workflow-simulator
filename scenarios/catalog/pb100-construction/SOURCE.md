# pb100-construction

## 价值

本目录把 `scenarios/drafts/pb100-construction/current` 的 11 份施工机制草案真固化为 catalog 载体：
每份补齐 catalog profile 三件（`source.kind=synthetic` + 意图/源锚点、`teeth.controls` + 对应见证回执、`reviewRef`），
并逐份配一份变异见证（`witnesses/` + 对应突变 `targets/` 脚本）证明其断言确实会咬。
目标脚本字节与 draft 的 `target.sha256` 逐字节一致，**0 处 re-anchor**。

- 地图与迁移授权：`pi-workflow-simulator#37`、`pi-workflow-simulator#127`、`pi-workflow-simulator#149`
- 固化样板：`pi-workflow-simulator#135`、`pi-workflow-simulator#136`、`pi-workflow-simulator#143`
- 源工单：`pi-bookmark#111`、`pi-bookmark#112`、`pi-bookmark#113`、`pi-bookmark#114`、`pi-bookmark#89`、`pi-bookmark#100`
- 证据与门禁：`npm run catalog:index && npm run catalog:check`；`test/scenario/catalog-legs.test.ts`（载体重放 / 牙齿指针与回执 / `checkTeeth` 重跑）；`test/guards/scenarios-layout.test.ts`

## 字节来源（targets/）

| 资产 | sha256 | 作者时刻字节来源 |
| --- | --- | --- |
| `pb100-construction.js` | `13aaffafb37b2fc4c14e31e1a0e3091cf84e39f0a12cab9f213320ff973eb162` | 宿主 `/absolute/project/.pi/workflows/pb100-construction.js`（draft `wave-111-resume-v1` / `wave-112-v1` / `wave-113-v1` 的 target.sha256） |
| `pb100-construction-retry.js` | `d2ec3166a5117f0e02fa18422639085cb4b6f5c0805c71e65062b0f0019255f5` | 现场保全副本 `/mnt/tmp/pb100-construction/wave-111/pb100-construction.retry.js`（draft `wave-111-v1`） |
| `pb100-construction-v2.js` | `30d5a7adb47c893039183d770f8a8a06db4c1310af088581b143af655f43aca8` | 作者时刻字节副本 `/mnt/tmp/recover-149/pb100-construction-v2.authoring.js`（5 份 v2 载体的 target.sha256；宿主今日固定 `665a9d…` 是更晚修订，未用作本家族载体） |
| `pb100-89-loop.js` | `989ff4759c9d08bedefa344419bd52e4caa7fd0e3168ade9d772dc9ddf779226` | 宿主 `/absolute/project/.pi/workflows/pb100-89-loop.js`（draft `wave-89-static-v2`） |
| `pb100-map-audit-v2.js` | `1459a4c31140b803b72ce8c6dfd28609b6b5cf61aa0a795f83b4ceb0d1667b77` | 作者时刻字节副本 `/mnt/tmp/recover-149/pb100-map-audit-v2.authoring.js`（draft `wave-map-audit-v2`；宿主今日固定 `61cac…` 是更晚修订，未用作本载体） |

所有载体 context.cwd 统一固定为 `/mnt/tmp/wfsim-149-cwd`，避免公开树脱敏重写 scenario 字节后与牙齿回执失配。

## 逐份 triage（#127 闸门：四判据）

| draft | 判定 | 事故可溯 | 不重复 | 牙齿咬 | 非环境偶发 | 源锚点 |
| --- | --- | --- | --- | --- | --- | --- |
| `wave-111-v1` | KEEP | ✅ pi-bookmark#111 初始 run 失败、retry run PASS、reviewer PASS + merge | ✅ 唯一 digest / target sha | ✅ `witness-worker-brief-allows-subagents` → `worker-direct-ticket` | ✅ 独立 cwd/home/空 env 作者态复跑 2 launches PASS，全检查绿 | pi-bookmark#111 评论 14546/14547/14551 |
| `wave-111-resume-v1` | KEEP | ✅ pi-bookmark#111 输出契约中断后的 resume run（comment 14550）+ merge | ✅ 唯一 | ✅ `witness-resume-brief-drops-no-gate` → `resume-no-rework` | ✅ 独立 cwd/home/空 env 作者态复跑 2 launches PASS，resume 任务契约断言绿 | pi-bookmark#111 评论 14550/14551 |
| `wave-112-v1` | KEEP | ✅ pi-bookmark#112 施工 run + reviewer PASS + merge（comment 14554/14555） | ✅ 唯一 | ✅ `witness-reviewer-brief-drops-verification` → `reviewer-bounded` | ✅ 独立 cwd/home/空 env 作者态复跑 2 launches PASS | pi-bookmark#112 评论 14554/14555 |
| `wave-113-v1` | KEEP | ✅ pi-bookmark#113 施工 run + r4 PASS + merge（comment 14558/14559/14563） | ✅ 唯一 | ✅ `witness-worker-brief-drops-production-evidence` → `worker-direct-ticket` | ✅ 独立 cwd/home/空 env 作者态复跑 2 launches PASS | pi-bookmark#113 评论 14558/14559/14563 |
| `wave-114-89-v2` | KEEP | ✅ pi-bookmark#114→#89 双票队列 v2（comment 14565/14567/14570/14572） | ✅ 唯一 | ✅ `witness-brief-extra-dropped` → `worker-114-scope` + `worker-89-gets-base` | ✅ 独立 cwd/home/空 env 作者态复跑 4 launches PASS，handoff/base 传播绿 | pi-bookmark#114 评论 14565/14567/14570/14572 |
| `wave-89-static-v2` | KEEP | ✅ pi-bookmark#89 R4 静态 reviewer handoff（comment 14582/14584） | ✅ 唯一 | ✅ `witness-review-terminal-handoff-broken` → `review-terminal-handoff` | ✅ 独立 cwd/home/空 env 作者态复跑 1 launch PASS | pi-bookmark#89 评论 14582/14584 |
| `wave-89-v2` | KEEP | ✅ pi-bookmark#89 v2 单票收口（comment 14566/14574/14581/14582） | ✅ 唯一 | ✅ `witness-next-ticket-marker-broken` → `review-terminal-handoff` | ✅ 独立 cwd/home/空 env 作者态复跑 2 launches PASS | pi-bookmark#89 评论 14566/14574/14582 |
| `wave-queue-v2` | KEEP | ✅ pi-bookmark#113→#114 v2 双票队列（comment 14563/14565/14570） | ✅ 唯一 | ✅ `witness-base-propagation-dropped` → `next-worker-gets-base` + `second-base-propagated` | ✅ 独立 cwd/home/空 env 作者态复跑 4 launches PASS | pi-bookmark#114 评论 14565/14570/14572 |
| `wave-recovery-v2` | KEEP | ✅ pi-bookmark#113 输出契约中断后的恢复/返工（comment 14559/14563） | ✅ 唯一 | ✅ `witness-recovery-brief-drops-contract` → `recovery-brief` | ✅ 独立 cwd/home/空 env 作者态复跑 5 launches PASS | pi-bookmark#113 评论 14559/14563 |
| `wave-review-verdict-v2` | KEEP | ✅ pi-bookmark#114 Markdown VERDICT 解析回归（comment 14569/14570/14572） | ✅ 唯一 | ✅ `witness-verdict-fallback-dropped` → `aggregate-ok` + `markdown-integrated` | ✅ 独立 cwd/home/空 env 作者态复跑 2 launches PASS | pi-bookmark#114 评论 14569/14570/14572 |
| `wave-map-audit-v2` | KEEP | ✅ pi-bookmark#100 整图审计 FAIL→repair→PASS 循环（comment 14568/14570/14585） | ✅ 唯一 | ✅ `witness-repair-brief-drops-findings` → `repair-gets-findings` | ✅ 独立 cwd/home/空 env 作者态复跑 3 launches PASS | pi-bookmark#100 评论 14568/14570/14585 |

四判据（事故可溯 / 不重复 / 牙齿咬 / 非环境偶发）全绿，无 DROP：11 份均来自真实施工/回归波次的可追溯锚点；独立 cwd/home/空 env 作者态复跑 PASS 且脚本无时钟/文件系统/网络依赖；逐份有独立变异见证；当前 catalog 全域没有相同 exact digest（#127「不重复」判据域），也没有跨族 target sha 重复；drafts 不在该判据域内。所有 source.rationale 中的 UUID 均直接核对自所引评论原文（扫描 22 份文档 / 26 个 UUID，零未命中）。每份 source rationale 均声明：expectation 表只是派发形状/任务契约/聚合结果证据，不是缺陷复现，也不是对交付质量的裁决。

## 变异见证与牙齿回执

每份载体一份 witness（`witnesses/`），其 `target` 是载体目标脚本的**单点突变副本**（`targets/`），
每份载体与 witness 各一条回执（`teeth/*.json`），`witnessSha256` 按当前 witness scenario 字节计算，`failedChecks` 与 `declaredFailedChecks` 一致且为排序后的实测失败集；`decisionRef` 指向该份来源票。

| 载体 | 见证 | 突变点 | 实测 failedChecks |
| --- | --- | --- | --- |
| `wave-111-v1` | `witness-worker-brief-allows-subagents` | retry Worker 任务 `不得派生子代理` → `可派生子代理` | `worker-direct-ticket` |
| `wave-111-resume-v1` | `witness-resume-brief-drops-no-gate` | resume 任务 `不重跑全量门禁` → `可重跑全量门禁` | `resume-no-rework` |
| `wave-112-v1` | `witness-reviewer-brief-drops-verification` | Reviewer 任务 `凭证验伪` → `仅做格式检查` | `reviewer-bounded` |
| `wave-113-v1` | `witness-worker-brief-drops-production-evidence` | Worker 任务 `生产路径可执行证据` → `仅需单元测试证据` | `worker-direct-ticket` |
| `wave-114-89-v2` | `witness-brief-extra-dropped` | v2 Worker 任务丢弃 `briefExtra` | `worker-114-scope`, `worker-89-gets-base` |
| `wave-89-static-v2` | `witness-review-terminal-handoff-broken` | 89-loop `NEXT_TICKET: NONE` → `UNKNOWN` | `review-terminal-handoff` |
| `wave-89-v2` | `witness-next-ticket-marker-broken` | v2 `NEXT_TICKET: NONE` → `UNKNOWN` | `review-terminal-handoff` |
| `wave-queue-v2` | `witness-base-propagation-dropped` | v2 下一票 baseRevision 不再取 integratedBase | `next-worker-gets-base`, `second-base-propagated` |
| `wave-recovery-v2` | `witness-recovery-brief-drops-contract` | recovery 任务契约句缺失 | `recovery-brief` |
| `wave-review-verdict-v2` | `witness-verdict-fallback-dropped` | `reviewVerdict` 删除 `VERDICT` fallback | `aggregate-ok`, `markdown-integrated` |
| `wave-map-audit-v2` | `witness-repair-brief-drops-findings` | repair 任务不再携带 Reviewer 原文 | `repair-gets-findings` |

回执与见证的对应关系、指针、哈希与失败集由 `test/scenario/catalog-legs.test.ts` 逐条校验；`checkTeeth` 会真实重跑每条 control。
