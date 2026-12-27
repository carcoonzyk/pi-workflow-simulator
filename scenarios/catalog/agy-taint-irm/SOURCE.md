# agy-taint-irm — source and evidence

Family `agy-taint-irm` publishes one carrier scenario together with its mutation
witness and teeth receipts. The authoring draft is
`scenarios/drafts/agy-taint-irm/r544/clean-pass-r1.scenario.json` (draft profile);
the catalog copy adds the catalog-profile evidence fields (`source`, `teeth`,
`reviewRef`) and pins package-relative targets.

## Target

| 项 | 值 |
| --- | --- |
| 包内资产 | `scenarios/catalog/agy-taint-irm/targets/agy-taint-irm-loop.js` |
| sha256 | `5a04b25b7423582003af638f64e6e5b2a80be2ebe1b1dfda186d801163a2719b` |
| 作者路径 | `/mnt/tmp/lanes/agy-taint-irm/workflow.js`（draft 记录的作者路径；固化时逐字节物化进 catalog target，源文件与 draft `target.sha256` 逐字节相符） |
| carrier | `agy-taint-irm/clean-pass-r1`（`expect.verdict = PASS`，6 checks / 2 launches） |
| source | `incident`（`ai-proxy-sentinel#544`；终局验收评论 13306，workflow 12d2ae00，reviewer VERDICT: PASS） |

## 见证与牙齿

| 项 | 值 |
| --- | --- |
| witness | `agy-taint-irm/witness-worker-brief-taint-mechanics`（`expect.verdict = VIOLATION`） |
| witness 资产 | `scenarios/catalog/agy-taint-irm/targets/witness-worker-brief-taint-mechanics.js` |
| witness 资产 sha256 | `f4b7347ca2ff4d894b11effbf3afe24f9868343d3df3a8d79101afa33ea25b90` |
| 变异 | `workerTask()` 中 3 处 `gemini.google.com` → `gemini.example.invalid`（第 67/71/74 行，仅 worker 任务书；reviewer 任务书第 93 行保持不变） |
| 点名失败判据 | `worker-brief-names-taint-mechanics` |
| 回执 | `scenarios/catalog/agy-taint-irm/teeth/clean-pass-r1.json`、`scenarios/catalog/agy-taint-irm/teeth/witness-worker-brief-taint-mechanics.json` |
| witness scenario sha256 | `1e81114994ddd9adeb8e3fb2e88371016cf4ce45d1656c6ce3596102b05e0a2e` |
| reviewRef | `ai-proxy-sentinel#544` comment `13306` |

## Triage（#127 闸门）

| 草稿路径 | KEEP/DROP | 事故可溯 | 不重复 | 牙齿咬 | 非环境偶发 | 依据 |
| --- | --- | --- | --- | --- | --- | --- |
| `scenarios/drafts/agy-taint-irm/r544/clean-pass-r1.scenario.json` | **KEEP** | ✅ | ✅ | ✅ | ✅ | ① `source.kind = incident`，`issues = ["ai-proxy-sentinel#544"]`（真实 Closed 事故票，终局验收评论 13306）；target 为事故真实 workflow 字节（sha 与 draft 逐字节相符）；② exact case digest 与全部 catalog case 零重复，target sha 在其它族零重复；③ witness 实测 `VIOLATION` 且 `failedChecks = ["worker-brief-names-taint-mechanics"]` 与回执/控制声明逐项相等；④ target 已包内相对化、无时钟/文件系统依赖，fresh cwd 与公开树复跑稳定。 |

## 证据约定

- `witnesses/witness-worker-brief-taint-mechanics.scenario.json`：与 carrier 共享 `args` / `results` /
  `checks` / `source` / `reviewRef`，只把目标换成注入变异的 witness，因此唯一红点是
  `worker-brief-names-taint-mechanics`。
- `teeth/*.json`：每份 catalog 文档一条回执（`reference` / `witnessPath` /
  `witnessSha256` / `verdict` / `failedChecks` / `declaredFailedChecks` / `decisionRef`）。
- `test/scenario/catalog-legs.test.ts` 逐条核对回执是否由当前 witness 字节哈希而来，并用产品自身
  `checkTeeth` 重跑已发布控制；`src/catalog/command.ts` 的 `catalog:index` / `catalog:check`
  负责索引构建与摘要复核。
