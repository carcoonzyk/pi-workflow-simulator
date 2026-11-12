# workflow-verdict-routing — carrier sources

本目录是 R14 / R15 事故语料的固化载体（scenario pack + 单场景 + teeth 见证），把
`scenarios/r14-wayfinder-loop` 与 `scenarios/r15-delivery` 的全部腿迁成
JSON v2 契约（contract #38/#42/#43/#45）。旧 TS 模块**原样保留**，删除属 C5。

## 载体

| 文档 | 载体 | case 数 | 目标脚本 | 作者时刻锚 |
| --- | --- | --- | --- | --- |
| `wayfinder-a552.pack.json` | wayfinder-a552 | 12 | Aether `.pi/workflows/wayfinder-loop.js` | `6dd0d016…`（re-anchor） |
| `wayfinder-a554.scenario.json` | wayfinder-a554 | 1（单场景） | 同上 | `6dd0d016…`（re-anchor） |
| `wayfinder-a554-r3-converge.scenario.json` | wayfinder-a554-r3-converge | 1（单场景） | 同上 | `7cde1786…`（= pinned） |
| `wayfinder-a554-verify.scenario.json` | wayfinder-a554-verify | 1（单场景） | 同上 | `7cde1786…`（= pinned） |
| `wayfinder-a555.scenario.json` | wayfinder-a555 | 1（单场景） | 同上 | `7cde1786…`（= pinned） |
| `wayfinder-a561.scenario.json` | wayfinder-a561 | 1（单场景） | 同上 | `7cde1786…`（= pinned） |
| `wayfinder-a562.scenario.json` | wayfinder-a562 | 1（单场景） | 同上 | `7cde1786…`（= pinned） |
| `delivery.pack.json` | delivery | 13 | LivingMemory `.pi/workflows/lm-delivery-loop.js` | `6d1af38f…`（re-anchor） |

`cases.minItems = 2` 不允许单 case pack，且 a554 系与 a555/a561/a562 的 `args`（runTag /
lane / cwd / evidenceRoot / reviewRounds）互不相同，因此按 contract #43 §1「每 carrier 一份
target/args/context」各自成为**独立单场景载体文档**：一个载体一条腿，共享字段不与其它 case 混用。

family `workflow-verdict-routing` 只描述失效机制（判据路由 / 派生路径 / 屏障形状 /
熔断身份，即 pi-workflow-simulator#30–#34）；carrier 描述逻辑目标载体 + 派发 args 族。

## 目标锚与作者时刻摘要（re-anchor 决策）

25 条腿（12 条既有 R14 + 13 条 R15）的**作者时刻锚**与**现行钉住锚**不同；5 条 a5xx 腿
（#71 冻结）直接以现行字节为作者时刻锚，不涉及 re-anchor。按 contract #44 §Q5「任何
re-anchor 都另开明确证据决策，不做自动 codemod」与 #69 裁决（评论 9688「分级保全」）：

- **作者时刻摘要是一等机器可读字段**，落在 `provenance/<carrier>.json`：`authoring.sha256`
  （作者时刻）、`target.sha256`（现行钉住）、`authoring.recordedBy`
  （`frozen-fixture` / `ts-module` / `pinned`）、`authoring.recoverable`、
  `authoring.evidence`、`decision{issue,comment}`。守卫从该元数据读取，而不是抓散文。
- 为什么不写进载体文档本体：`schemas/v2/scenario.base.schema.json` 对 `meta` / `source` /
  信封都是 `unevaluatedProperties: false`，新增字段属于 schema 契约变更，而 `schemas/**`
  与 `src/**` 不在本 lane 文件域内（C1-BRIEF §6）。因此元数据以**同目录兄弟文档**随包发布。
- `source.note` 仍同时写两个摘要——那是同一事实的**第二处独立陈述**，散文与元数据互相校验。
- 现行 catalog 目标字节仍是 `7cde1786…`（Aether）/ `be697301…`（LivingMemory），按 contract
  #42 §1 由磁盘实际字节算得；**没有**把发布 catalog 改回旧字节。

### #69 两条证据链

- **链 A（作者时刻差分，12 条既有 R14 腿 + 5 条新腿）**：作者时刻字节 `6dd0d016…` 冻在
  `test/scenario/fixtures/wayfinder-loop.authoring-6dd0d016.js`（test-only，`files`
  只发 `scenarios/catalog`，故不进发布包），摘要钉在测试里；JSON 侧把载体文档改写成 draft
  （只换 target 绑定）后跑同一轨迹，逐腿比较 execution.outcome / calls（key@occurrence +
  params）/ verdict / failedChecks 四轴。见 `test/scenario/r14-r15-pack-authoring.test.ts`。
- **链 B（现行字节重放，全部 30 腿）**：发布 catalog 钉现行字节，全部腿的 TS↔JSON 四轴差分
  继续存在且绿，见 `test/scenario/r14-r15-pack-migration.test.ts`。
- **R15 只有链 B**：`6d1af38f…` 不可恢复（`.pi/workflows` 未入 Git、全盘无副本），故证据措辞
  只能是「现行字节重放等价」，不得冒充「作者时刻字节等价」；`provenance/delivery.json`
  的 `recoverable:false` 即这条事实的机器可读形式。

## teeth 与见证

每个 case 的 `teeth.controls[0]` 指向 **`witnesses/` 下的已发布见证场景**：

- 见证是单场景文档（`witnesses/<carrier>-mut-<case>.scenario.json`），走 catalog profile，
  与目标脚本、共享 args 绑定，`expect.verdict = VIOLATION`；
- 引用形如 `workflow-verdict-routing/wayfinder-a552-mut-clean-pass`，**由产品自身的
  locator（scenarios/catalog ∪ scenarios/candidates）解析**，因此 checkTeeth 能真的重跑；
- 每个见证自身的 `teeth.controls[0]` 是自指（指向自己），声明「重跑我必然红在这些断言」——
  与产品 promotion 夹具的见证形状同构；
- 30 条 rerun 回执提交在 `teeth/<carrier>--<case>.json`（reference / caseName / witnessPath /
  witnessSha256 / verdict / failedChecks / declaredFailedChecks / decisionRef），随包发布；
- `test/scenario/r14-r15-pack-teeth.test.ts` 用真实 `checkTeeth` 重跑全部 30 条，逐条核对
  「实测失败集合 == 声明集合」，并核对每条回执与其自身 rerun 逐项一致（回执过期即红）。

其中两条腿是**行为级缺陷复现**（`kind = defect-reproduction`）：`wayfinder-a552` 的
stall-identity（重复机制被判 PASS）与 `delivery` 的 capped（封顶轮被判 PASS）；
其余 28 条是断言变异（`kind = mutation`，精确红在被变异的那条检查）。

### `wayfinder-a552` 的第 12 条 case：`report-missing`（#30 第三条关单条件，C6c）

`report-missing` **不属于 R14 迁移腿**，也**没有 TS 对应物**：R14/R15 的 TypeScript 模块与其差分
已在 C5（pi-workflow-simulator#68）删除，因此它的「缺陷/修复差分」是 JSON 契约内、同一轨迹的两半：

| 文档 | 主张 | 现行 target 实测 |
| --- | --- | --- |
| case `report-missing` | 缺报告是**独立拒绝原因**（`REPORT_MISSING` / `report-missing`） | `PASS`（9 条检查全过，零 `fix-` 派发） |
| `witnesses/wayfinder-a552-mut-report-missing.scenario.json`（同 target、同 `results`） | 缺报告只是「判词解析失败」（`REVIEW_UNPARSED` / `verdict-unparsed`） | `VIOLATION`，精确红在 `missing-report-is-treated-as-an-unparsed-verdict/{status,rejection}` |

- 轨迹：reviewer 被绑定在 `review-round-0.md`，但它的回执 `outputReference` 指向
  `review-round-1.md`；lane 停在 `REPORT_MISSING`/`report-missing`、`verdict: "UNKNOWN"`、
  `rounds: 0`，后续零派发。
- 回执：`teeth/wayfinder-a552--report-missing.json`，由真实 rerun 写入
  （reference / caseName / witnessSha256 / verdict / 实测失败集 / 声明失败集）。
- 守卫：`test/scenario/report-missing-carrier.test.ts`（5 test）重跑上述两份文档并逐项核对回执；
  **不是** `test/scenario/r14-r15-pack-teeth.test.ts` —— 后者按迁移表只跑 30 条 R14/R15 腿，
  新增的这条腿不在那张表里，硬塞进去会让「30 条迁移腿」这个事实失真。
- 这条腿只在 launch 边界保真时才可达：
  `src/kernel/launch-bridge.ts` `toKernelResult()` 曾把 `artifactPaths` 写死 `[]` 并丢弃
  `outputReference`，使两个 carrier 的 `REPORT_MISSING` 分支成为死代码。修复记录见
  `docs/evidence/C/projection-fidelity.md`。

## 其它守卫

- 迁移表的目录对账：两个 carrier 目录的 `*.ts`（除共享 `definition.ts`）必须与迁移表逐文件
  一致，新增腿漏迁会让 check 红（`test/scenario/r14-r15-pack-migration.test.ts`）；
- 断言移除：从已发布 case 删一条检查后文档仍可编译，只有 census 会红并点名；
- 选择器闭合：case 不得覆盖 target/args/context；单场景禁 `--case`；pack 必须选 case；
- 来源覆盖：family 目录下每一份载体文档必须被**恰好一份** provenance 元数据描述，孤儿与缺失
  双向点名（`test/scenario/r14-r15-pack-contract.test.ts`）。

## reviewRef

`reviewRef` 指向**稳定的证据决策**，不是自证（contract #38 §5）：

- re-anchor 载体（a552 / a554 / delivery 及其 25 条见证）→
  pi-workflow-simulator#69 评论 9688（分级保全裁决）；
- #71 冻结的五条新载体及其 5 条见证 → pi-workflow-simulator#71 评论 9694（冻结与验收口径）。

本批字节的 fresh-review 通过记录在 pi-workflow-simulator#64 的评论上（评审后分配评论 id）；
评审通过后如需再更新指针，必须同时重算 `catalog.index.json` 与 30 份回执的 `witnessSha256`。
