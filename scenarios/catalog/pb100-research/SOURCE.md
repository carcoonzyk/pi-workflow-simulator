# pb100-research — source and evidence

Family `pb100-research` publishes one carrier scenario together with its mutation
witness and teeth receipts. The authoring draft is
`scenarios/drafts/pb100-research/current/parallel-research-v4.scenario.json`
(draft profile; it carries no `source` / `teeth` / `reviewRef`); the catalog copy
adds the catalog-profile evidence fields (`source`, `teeth`, `reviewRef`) and pins
a package-relative target. `source.kind = synthetic`: the scenario is an authored
replay of the `pi-bookmark#100` four-lane research workflow
(`/absolute/project/.pi/workflows/pb100-research.js`, sha256
`552f7579e510acfb8335ceeeaa42aa1cb9b3ce67bda89077872a2a15d978ddca`) with its
four-ticket payload (`pi-bookmark#101/#102/#103/#106`). `context.cwd` is pinned to
`/mnt/tmp/wfsim-148-cwd` (a caller `--cwd` still overrides it; the draft carried
the machine path `/absolute/project`).

## Value triage（#127 四判据，固化前）

| 草稿路径 | KEEP/DROP | 事故可溯 | 不重复 | 牙齿咬 | 非环境偶发 | 依据 |
| --- | --- | --- | --- | --- | --- | --- |
| `scenarios/drafts/pb100-research/current/parallel-research.scenario.json` | **DROP** | ❌ | ❌ | ❌ | ❌ | 首版（结构化输出 `structuredOutput` 表）；`validate` 拒绝 `/target/sha256`：声明 `564d1d20…` 与现存唯一作者 target `552f7579…` 不符，旧字节不可得，无法复现事故时刻；被 v4 取代；无 witness/teeth，留在 drafts 不固化。 |
| `scenarios/drafts/pb100-research/current/parallel-research-v2.scenario.json` | **DROP** | ❌ | ❌ | ❌ | ❌ | 在首版上加 `controls` 但误用字符串 selector；`validate` 拒绝 28 条 schema issue（`/controls/*/resolve`、`/controls/*/afterStarted/*` 必须为 object，缺 `timeout`/`stop`）；同时声明过期 target sha `564d1d20…`；无 witness/teeth，不可提升。 |
| `scenarios/drafts/pb100-research/current/parallel-research-v3.scenario.json` | **DROP** | ❌ | ❌ | ❌ | ❌ | `controls` 已修为 `{key}` 对象，但仍钉过期 target sha `564d1d20…`（`validate` 拒绝 `/target/sha256`）；结果表假定 `outputSchema`/`structuredOutput`，`pi-bookmark#100` 评论 `14506` 已记录该形状在仿真投影中为 `missing`，随后由 v4 逐行机器标记取代；无 witness/teeth，留在 drafts。 |
| `scenarios/drafts/pb100-research/current/parallel-research-v4.scenario.json` | **KEEP** | ✅ | ✅ | ✅ | ✅ | ① 事故可溯：`source.kind = synthetic` 的 rationale 点名真实 `pi-bookmark#100` 四路研究派发；`pi-bookmark#100` 评论 `14506` 记录 `pb100-research.js` sha256 `552f7579…`、本草稿 scenario sha256 `95913c69…`、仿真 `PASS 12/12 checks / 4 launches`；评论 `14512` 记录真实 run `225a8707-5f71-46b9-a05a-23f5fb0d6e56`（四个 child completed，因报告缺机器标记而 `ok:false`）；评论 `14527` 记录 #101/#102/#103/#106 fresh reviewer PASS 并关闭；authoring target 现文件 sha256 与 draft `target.sha256` `552f7579…` 逐字节相符；② 不重复：固化前 catalog 200 rows / 152 docs 中 family `pb100-research` 为空；固化后 `analyzeScenarioTree`（154 files / 202 cases）中 carrier digest `c14fda8f…`、witness digest `c5530104…`、target sha `552f7579…`/`ddf3b40c…`、args digest、reference 与其它 200 个 case 零碰撞，family findings 0（存量 2 exact-duplicate + 4 mechanism-candidate 均属其它族）；③ 牙齿咬：mutation witness 把 `marker(result.output, "RESEARCH_STATUS")` 改为 `marker(result.output, "STATUS")` 后实跑 `VIOLATION`，failed set 精确等于 `["aggregate-ok","init-research-done","mechanism-research-done","model-research-done","replay-research-done"]`（7 pass / 5 fail），回执 sha 与 witness 字节一致，并由产品 `checkTeeth` 重跑与 `catalog-legs` 覆盖；④ 非环境偶发：target 物化为包根相对 `scenarios/catalog/pb100-research/targets/pb100-research.js`，脚本无 `Date`/`Math.random`/`setTimeout`/`process`/`fetch`/`require(`/`import(`/`node:fs` 依赖（静态扫描 0 命中）；独立 cwd + 独立 home + 空 env 复跑 carrier `PASS` / witness `VIOLATION` 不变。 |

结论：1/4 KEEP（`parallel-research-v4`）→ 真固化进
`scenarios/catalog/pb100-research/`；3/4 DROP（v1/v2/v3）按 #127 口径留在
`scenarios/drafts/pb100-research/current/` 不进 catalog。固化结果含 1 份 carrier +
1 份 mutation witness + 2 份 teeth 回执。

## Target

| 项 | 值 |
| --- | --- |
| 包内资产 | `scenarios/catalog/pb100-research/targets/pb100-research.js` |
| sha256 | `552f7579e510acfb8335ceeeaa42aa1cb9b3ce67bda89077872a2a15d978ddca` |
| 作者路径 | `/absolute/project/.pi/workflows/pb100-research.js`（draft 记录路径；固化时逐字节物化进 catalog target，sha256 与 draft `target.sha256` 逐字节相符） |
| carrier | `pb100-research/parallel-research-v4`（`expect.verdict = PASS`，12 checks / 4 launches） |
| 运行上下文 | `context.cwd = /mnt/tmp/wfsim-148-cwd`（caller 仍可用 `--cwd` 覆盖） |

## 见证与牙齿

| 项 | 值 |
| --- | --- |
| witness | `pb100-research/witness-status-marker-key-dropped`（`expect.verdict = VIOLATION`） |
| witness 资产 | `scenarios/catalog/pb100-research/targets/witness-status-marker-key-dropped.js` |
| witness 资产 sha256 | `ddf3b40c26d9843f3dbc8188034e9fac0b5ecb60bb9affac9759dba8095e3bbb` |
| 变异 | 第 30 行 `marker(result.output, "RESEARCH_STATUS")` → `marker(result.output, "STATUS")`（逐行机器标记读取键漂移；4 次 launch、结果表、任务书字节不变） |
| 点名失败判据 | `aggregate-ok`、`init-research-done`、`mechanism-research-done`、`model-research-done`、`replay-research-done` |
| 回执 | `scenarios/catalog/pb100-research/teeth/parallel-research-v4.json`、`scenarios/catalog/pb100-research/teeth/witness-status-marker-key-dropped.json` |
| witness scenario sha256 | `25d1370180931c73b96005f89f438e4e54a7e3ee99bc6e0de456ea11b82d6658` |
| reviewRef | `pi-bookmark#100` comment `14506` |

## 证据约定

- `witnesses/witness-status-marker-key-dropped.scenario.json`：与 carrier 共享
  `source` / `context` / `args` / `results` / `checks` / `reviewRef`，只把目标换成
  读错标记键的 witness，并把 `expect` 改为 `VIOLATION` +
  `failedChecks = ["aggregate-ok","init-research-done","mechanism-research-done","model-research-done","replay-research-done"]`。
- `teeth/*.json`：每份 catalog 文档一条回执（`reference` / `caseName` /
  `witnessPath` / `witnessSha256` / `verdict` / `failedChecks` /
  `declaredFailedChecks` / `decisionRef`）。
- `test/scenario/catalog-legs.test.ts` 逐条核对回执是否由当前 witness 字节哈希而来，并用产品自身
  `checkTeeth` 重跑已发布控制；`src/catalog/command.ts` 的 `catalog:index` / `catalog:check`
  负责索引构建与摘要复核。
