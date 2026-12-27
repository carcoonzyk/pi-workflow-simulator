# stage2 — source and evidence

Family `stage2` publishes three carrier scenarios together with their
defect-reproduction witnesses and teeth receipts. The authoring drafts are
`scenarios/drafts/stage2/w5-20261218/pb6-three-tickets.scenario.json`,
`scenarios/drafts/stage2/w6-20261218/pb6b-resume.scenario.json` and
`scenarios/drafts/stage2/w7-20261218/pb7-conflict-resolve.scenario.json`
(draft profile); the catalog copies add the catalog-profile evidence fields
(`source`, `teeth`, `reviewRef`) and pin package-relative targets.

## Target

| 包内资产 | sha256 | 作者路径 | carrier | source.kind | reviewRef |
| --- | --- | --- | --- | --- | --- |
| `scenarios/catalog/stage2/targets/smoke-stage2.js` | `6cbfd9b6eaa49d3bdd41ab90dd9e0a727559f005862efd11ca92d0a41687ab3f` | `.pi/workflows/smoke-stage2.js` | `stage2/pb6-three-tickets`（`expect.verdict = PASS`） | `synthetic` | `pi-bookmark#36` comment `14113` |
| `scenarios/catalog/stage2/targets/smoke-stage2b.js` | `0e83eb90ca57ee2e52263a91f65f9e571d874c6c7dae8a273a266fc21d4d5d39` | `.pi/workflows/smoke-stage2b.js` | `stage2/pb6b-resume`（`expect.verdict = PASS`） | `incident`（`pi-bookmark#36/#37/#38/#39`） | `pi-bookmark#39` comment `14116` |
| `scenarios/catalog/stage2/targets/smoke-stage2c.js` | `05de12acb7b90b2d30de67fed40cf76bb619234c8eae4df28dac13c164f33284` | `.pi/workflows/smoke-stage2c.js` | `stage2/pb7-conflict-resolve`（`expect.verdict = PASS`） | `incident`（`pi-bookmark#36/#37/#38/#39`） | `pi-bookmark#39` comment `14116` |

## 见证与牙齿

| carrier | witness（`expect.verdict = VIOLATION`） | witness 资产 | witness sha256 | 变异 | 点名失败判据 | 回执 |
| --- | --- | --- | --- | --- | --- | --- |
| `pb6-three-tickets` | `stage2/witness-pb6-review-reruns-gate` | `scenarios/catalog/stage2/targets/witness-pb6-review-reruns-gate.js` | `1e5dc9d84ce4aebbb56eae8ae5941a15056bbd67f9101578feaf8e87fb8b4b18` | 第 136 行 review 任务书由「禁重跑全量门禁」改为「允许重跑全量门禁 `npm run gate`」，其余派发形状/轨迹不变 | `review-task-no-gate-rerun` | `teeth/pb6-three-tickets.json`、`teeth/witness-pb6-review-reruns-gate.json` |
| `pb6b-resume` | `stage2/witness-pb6b-precondition-dirty` | `scenarios/catalog/stage2/targets/witness-pb6b-precondition-dirty.js` | `33b3f101c4378d4628310017b48ce847b1e3f6ef1d7a2b58bdb07f5ca3593113` | 第 95–96 行合流前置门禁由「跟踪面 0 改动 + U0 清单前后一致」改回「`git status --porcelain` 必须 0 行（既有未跟踪文件也阻断）」 | `merge-a-baseline-precondition` | `teeth/pb6b-resume.json`、`teeth/witness-pb6b-precondition-dirty.json` |
| `pb7-conflict-resolve` | `stage2/witness-pb7-no-resolution-rule` | `scenarios/catalog/stage2/targets/witness-pb7-no-resolution-rule.js` | `52f99914032051e8c9b9c98adceb06a37e989ff103972259d6455d4fd2153b42` | 第 107–108 行冲突消解任务书去掉「命令面取 #36、日志面取 #37、grep 自检」口径，改为「按 git 常规最小消解」 | `resolve-task-has-resolution-rule` | `teeth/pb7-conflict-resolve.json`、`teeth/witness-pb7-no-resolution-rule.json` |

## 证据约定

- `witnesses/<witness>.scenario.json`：与对应 carrier 共享 `args` / `results` / `checks`，
  只把目标换成见证资产，因此唯一红点就是表中点名的失败判据。
- `teeth/*.json`：每份 catalog 文档一条回执（`reference` / `witnessPath` / `witnessSha256` /
  `verdict` / `failedChecks` / `declaredFailedChecks` / `decisionRef`）。carrier 的
  `teeth.controls[0].report` 指向 carrier 回执，witness 的 `teeth.controls[0].report` 自指。
- `test/scenario/catalog-legs.test.ts` 逐条核对回执是否由当前 witness 字节哈希而来，并用产品自身
  `checkTeeth` 重跑已发布控制；`src/catalog/command.ts` 的 `catalog:index` / `catalog:check`
  负责索引构建与摘要复核。
