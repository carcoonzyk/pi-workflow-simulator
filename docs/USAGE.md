# 使用说明（v0.1）

一句话：**用同一份原样工作流脚本 + 一份场景结果表，换掉真实子代理的外部结果，判断场景内不变量。**
它不派发真实子代理、模型、工具或 worktree，不改工作流，不上传、不建单。

本文每条都对应仓库源码，不写口号。凡"应该"类要求都以文件为锚点：
`src/cli/index.ts`（CLI）、`src/extension/tool.ts`（Codemode 工具）、
`src/report/*`（报告与退出码）、`src/scenario/*`（判定）、`src/kernel/*`（运行时边界）。

## 1. 两个入口，同一条管线

两个入口都是薄适配器，共用 `src/cli/json-simulation.ts` 的 `simulateJson()`：一次场景只有一条运行管线，
所以"同一场景、同一判定"是结构事实，不是约定。

```bash
# 进程入口（bin/pi-workflow-simulator.mjs → src/cli/index.ts:main）
pi-workflow-simulator run --catalog-id round-loop-gating/loop--clean-pass --cwd /abs/project
pi-workflow-simulator validate scenarios/catalog/round-loop-gating/loop.pack.json --case stall
```

> **硬切换已落地（pi-workflow-simulator#68）**：v0.1 的 `.ts` 场景模块（`scenarios/rN/*.ts`）与
> `scenarios/shared` 已从仓库删除，模块加载器、ReportV1 生产入口与 ESM 缓存缺陷（#36）一并消失。
> 现行交付**只有** JSON v2 载体（§10）：`.ts`/`.js`/`.mjs`/`.yaml` 输入一律 exit 2 +
> 具名 `scenario.unsupported-format`，且不读、不载、不跑。
> 旧 ReportV1 报告的导出保留为仓内只读脚本 `scripts/legacy/sanitize-report-v1.mjs`（§7），不进发布包。

```js
// Codemode 入口：按需发现，不常驻模型工具面（exposure = "codemode"）
const [match] = await searchTools({ query: "simulate workflow" });
await describeTool({ name: match.name });          // simulate_workflow
const result = await tools.simulate_workflow({ catalogId: "round-loop-gating/loop--clean-pass" });
result.outcomeCategory;   // "expectation-matched" | ... ；不要解析自然语言
result.artifacts;         // { reportPath, tracePath, summaryPath } 或 null
```

Codemode 工具**不接受** `validation` 之类的校验转述（`src/extension/tool.ts` 的参数 schema 里没有这个字段）：
前置校验在管线内部跑，调用方无法把一份"校验通过"的声明塞进来。

## 2. 场景形状（TS 模块形态 = 已删除）

> **已删除**：本节描述的是 v0.1 的 TS 场景模块（默认导出一份 `ScenarioDefinition`）。
> 模块加载器、`defineScenario` 形状校验与 R9-R15 的 TS 目录都在 pi-workflow-simulator#68 中删除，
> 生产交付是 §10 的 JSON v2 载体；下面这段代码只用于读懂历史报告与 `docs/evidence/C` 里的差分记录。
> 不要按它写新场景——今天写一个 `.ts` 场景，得到的是 exit 2 的 `scenario.unsupported-format`。

一个历史 TS 场景曾是一个模块，**默认导出**一份定义（`src/contracts/scenario.ts` 的 `ScenarioDefinition`）：

```ts
// 历史代码，已不可运行：defineScenario 随模块加载器一起删除。
// 现行等价物是 .scenario.json 文档，见 §10 与 schemas/v2/*.schema.json。
import { defineScenario } from "../src/preflight/index.ts";

export default defineScenario({
  context: { cwd: "/abs/project" },      // 可选：本次运行的 cwd（不写就必须 CLI --cwd）
  target: { path: "targets/ok-false.js", sha256: "<64 位小写 hex>" },
  args: { ticket: 104 },                 // 传给原脚本的原始 args，原样记录
  results: [                             // 结果表：匹配"实际 Fake Launch"，不匹配源码里的 runs.run 次数
    { when: { key: "lane-a" }, return: { ok: false, error: "child reported a business failure" } },
    { when: { key: "lane-b", occurrence: 2 }, throw: { name: "Error", message: "boom" } },
  ],
  controls: [                            // 可选：由事件驱动的完成/超时/停止，不等待真实墙钟
    { afterStarted: ["lane-a"], resolve: "lane-a" },
    { afterStarted: ["lane-a"], timeout: true },
  ],
  checks: {                              // 场景内不变量：抛错即 failed，读证据但不能控制运行时
    delivered: (context) => {
      if (context.result.value?.delivered === undefined) throw new Error("worker delivery missing");
    },
  },
  expect: { verdict: "PASS", failedChecks: [] },   // 复现预期，与实际判定分开比较
});
```

要点，逐条对应实现：

| 事实 | 依据 |
| --- | --- |
| ~~模块路径必须**绝对**，扩展名 `.ts/.js/.mjs`~~ → 现行：**只有** `.scenario.json`/`.pack.json` 被读取，其余后缀 exit 2 + `scenario.unsupported-format` | `src/cli/source-kind.ts` |
| `target.path`：draft 可绝对或包根相对，catalog 只可引用 `scenarios/catalog/` 内资产 | `src/scenario/compile/path.ts` |
| `target.sha256` 是磁盘字节的摘要；脚本内容一改就是另一个目标 | `src/preflight/target.ts` `readTarget` |
| 畸形场景是 exit 2、带定位的 `code/pointer`，不是一次模拟（V1 的 `defineScenario` 已随加载器删除，现行由 A1 schema 承担） | `schemas/v2/*.schema.json`、`src/scenario/json/schema.ts` |
| `results` 的 `when` 匹配**实际 Fake Launch**；同 key 同参数 fingerprint 的内核复用不消耗新条目 | `src/scenario/table.ts`、`src/kernel/*`；设计 #4 §2 |
| `return` 与 `throw` 二选一，顺序无意义；`fault.kind` 只是场景索引标签 | `src/contracts/scenario.ts` `ResultEntry` |
| `checks` 拿到的是只读证据 `{ result, calls }`，不能改运行时 | `src/contracts/scenario.ts` `CheckContext` |

现成范例：`scenarios/catalog/round-loop-gating/*`（R9：机器声明块 / 轮次携带 / 熔断）、
`scenarios/catalog/governed-lane-barrier/*`（R10-R13：串行屏障 / 有界修复轮 / 派发形状）、
`scenarios/catalog/**` 其余八族（R1-R8，`docs/incidents/` 逐条渲染）。
历史 TS 模块（`scenarios/r9..r15`、`scenarios/shared/evidence.ts`）已删除；
它们承载的四轴差分结果作为冻结证据留在 `docs/evidence/C/r14-r15-migration.md` §2，
现行行为由 `test/scenario/catalog-corpus-replay.test.ts` 逐 case 重放守护。

## 3. CLI 与退出码

```bash
pi-workflow-simulator validate <绝对 .scenario.json|.pack.json> [--case <case>] [--json]
pi-workflow-simulator validate --catalog-id <family>/<name|carrier--case> [--json]
pi-workflow-simulator run <绝对 .scenario.json|.pack.json> [--case <case>] [--cwd <绝对目录>] [--json]
pi-workflow-simulator run --catalog-id <family>/<name|carrier--case> [--cwd <绝对目录>] [--json]
pi-workflow-simulator sanitize <绝对 report.json> --out <绝对目录>     # 见 §7
pi-workflow-simulator --help
```

- **`--cwd` 永远不取 shell 当前目录**：不给 `--cwd` 就用场景自己的 `context.cwd`；两者都没有 → exit 2。
  原因在 `src/cli/index.ts` 文件头：否则 `agentsDigest` 会取决于调用者恰好站在哪个目录。
- `--json` 打印结构化 outcome（`outcomeCategory`/`exitCode`/`verdict`/路径…），而不是人读摘要。
- 退出码与 `outcomeCategory` 是同一张表（`src/report/outcome.ts` `CATEGORY_EXIT_CODES`）：

| 退出码 | outcomeCategory | 含义 | 有报告吗 |
| --- | --- | --- | --- |
| 0 | `expectation-matched` | 运行完成且**精确**符合 `expect`（缺陷版预期 VIOLATION 复现也是 0） | 有 |
| 1 | `expectation-unmatched` | 运行完成，但 verdict 或失败断言集不符合 `expect` | 有 |
| 2 | `usage-error` / `preflight-refused` | 命令行写错，或 场景/agent/args/来源/摘要 前置校验失败，**未启动模拟** | 无 |
| 3 | `unsupported` | 触达未建模能力 | 有 |
| 4 | `simulation-error` / `report-failed` | 运行器故障，或报告写/读回失败（**即使判定是 PASS**） | 无（写失败时） |

Codemode 侧拿到的是等价的 `outcomeCategory`，不需要解析退出码；且 `isError` 只在
退出码 2/4 时为 true——VIOLATION 是**成功完成**的一次模拟，不会被当成工具故障
（`src/extension/tool.ts` `runTool`）。

## 4. 四态判定 ≠ 执行结果 ≠ 复现预期

三个轴互相独立，报告里是三个字段，不允许互相顶替：

| 轴 | 取值 | 谁决定 |
| --- | --- | --- |
| `execution.outcome` | `completed` / `rejected` / `unsupported` / `simulation-error` | 目标脚本这次怎么结束的 |
| `verdict` | `PASS` / `VIOLATION` / `SIMULATION_ERROR` / `UNSUPPORTED` | 场景 `checks` 的结论（含优先级折叠） |
| `expectation.matched` | true / false | 实际 verdict + 失败断言集 是否等于 `expect` |

因此：

- 目标返回 `{ ok: false }`、抛错、被 `controls` 超时/停止，**都不自动等于 VIOLATION**；
  专门验证错误恢复的场景可以在目标 reject 时仍判 PASS（`test/scenarios/outcomes/throws.ts`、
  `timeout.ts`、`ok-false.ts`，断言在 `test/e2e/outcomes.test.ts`；该夹具树由 #66 从
  `scenarios/e2e/**` 整体搬进 test 领地，字节不变，见 `docs/evidence/C/hard-cutover.md` §2）。
- `SIMULATION_ERROR` 是**场景数据/调度/运行器**的问题（未命中调用、未消费条目、结果形状错误…），
  不是"工作流有 bug"。优先级由 `src/contracts/verdict.ts` 与报告校验器固定：
  任一 check error 强制 SIMULATION_ERROR，UNSUPPORTED 执行不可能得到 PASS/VIOLATION。
- `expectation` 永远不写进 `verdict`：`validateReportV1` 会拒绝把预期塞进判定
  （`src/contracts/report-validation.ts`）。

## 5. UNSUPPORTED 边界

触达未建模能力 → `UNSUPPORTED`（exit 3），并带 `{ feature, operation, reason }` 三元组；
脚本自己 `try/catch` 吞掉拒绝、在返回值里写 `PASS` 也洗不白（`test/e2e/unsupported.test.ts`）。

v0.1 未建模（逐条见 `docs/evidence/B/unsupported.md`）：

`runs.lanes` / `runs.host` / `runs.status` / `runs.steer` / `mission state` /
脚本自带 `timer.setTimeout` / 跨进程真实会话恢复（keyed receipt）/ 真实 Git、工单、文件核验
（无只读适配器，只能落 `runs.host`，因此只能 UNSUPPORTED）。

**不是** UNSUPPORTED 的边界（别误报）：

- 调用**自身参数**先被内核判非法（`runs.host("ci", { kind: "bogus" })`、`runs.steer("a", "   ")`）：
  内核在 trace/stub 之前抛自己的校验错，真机同错，属于忠实复现。
- 模拟器自身的 watchdog 卡死保护：那是 `SIMULATION_ERROR`，不是场景 timeout。
- 场景 `controls` 触发的 `timeout` / `stop`：正常执行事实（`rejected`），由 checks 决定判定。
- 结果表/控制数据缺陷：`SIMULATION_ERROR`。

## 6. 报告目录与三个文件

默认根目录是 `<cwd>/.pi/artifacts/runs`（项目内可审查；`.pi/` 是被模拟项目自己的编排载体目录，本仓已被 `.gitignore` 忽略）：

```text
.pi/artifacts/runs/<scenario-id>/<target-sha256>/<run-id>/
├── report.json     # 机器真源：身份、上下文、调用投影、逐项 check、verdict、expectation、产物路径
├── trace.jsonl     # 内核事件流原文：call.opened / call.settled / call.reused / emit，seq 单调递增
└── summary.md      # 人读摘要：判定、逐项 check、launches、control steps、faults、产物路径
```

- `<scenario-id>` 是场景文件名（净化后的 stem），`<target-sha256>` 是被模拟字节的摘要，
  `<run-id>` 形如 `20261110T040102345Z-1a2b3c4d`（`src/report/layout.ts`）。
- **路径必须指向真实文件**：写完后重新读回、重跑 `validateReportV1`、重新数 trace 的 seq、
  再 `stat` 三个文件；任一步失败是 exit 4，不是"大概写好了"（`src/report/write.ts`）。
- 拒绝覆盖已存在的产物：一个运行目录只装一次运行的证据。
- `summary.md` **不复制** `params.task`（渲染器根本不读 `calls[].params`），
  负控哨兵见 `test/report/summary.test.ts`。
- `trace.jsonl` 的 `call.opened` 事件**带** `params`，也就是说原始 trace 可能含 `params.task`。

## 7. 共享与脱敏（必须显式调用）

默认**不做任何自动脱敏**（设计 #7 §5）：`report.json` 保留 args、`params.task`、事件与 completion 事实，
因为"重试丢上文"这类事故只能靠这些证据复核。要给别人看时，显式导出：

```bash
# 只导出 ReportV2（现役报告）
pi-workflow-simulator sanitize /abs/.pi/artifacts/runs/<sourceKind>/<ref>/<sha>/<targetSha>/<run>/report.json --out /abs/shared-copy
# 旧的 ReportV1 报告：用仓内只读脚本，产品 CLI 会具名拒绝并指到这里
node scripts/legacy/sanitize-report-v1.mjs /abs/old/report.json --out /abs/shared-copy
```

产出两个文件（`src/cli/sanitize/{files,run,v2}.ts`）：

| 文件 | 内容 |
| --- | --- |
| `report.sanitized.json` | 共享版报告：`sanitized: true` + `sanitizedReportVersion: 2` + `sourceReportSchemaVersion: 2` + `sourceReportSha256` + `removedFieldCount`；**没有** `reportSchemaVersion` |
| `removed-fields.md` | 逐项删减清单（字段路径 / 策略），并写明哪些字段**故意保留** |

规则：

- **产品只导出 ReportV2**（pi-workflow-simulator#68 §4）：V1 输入是 exit 2 的具名拒绝，
  消息里直接给出 `scripts/legacy/sanitize-report-v1.mjs` 这条命令。
- 删除策略是枚举的：本地绝对路径（整字段删除）、`params.task`（只保留长度）。
  **不做关键词/正则猜密**。
- 清单与文件的对应关系是双向对账：写出后重新解析，marker 集合必须与清单逐项相等，
  多一个或少一个都是 exit 4。
- 共享版**过不了原始身份检查**：没有 `reportSchemaVersion`，`validateReportV2` 直接拒绝；
  把共享版再喂回 `sanitize` 也会 exit 2（"not a ReportV2"）。
  `test/cli/sanitize-v2.test.ts` 与 `test/cli/sanitize-v2-guard.test.ts` 两端都钉住。
- 旧 ReportV1 的导出语义冻结在 `scripts/legacy/sanitize-report-v1.mjs`：它只 import `node:` 内置模块，
  输出与删除前的实现**逐字节相同**（golden fixture `test/fixtures/legacy-sanitize/`，
  由 `test/cli/legacy-sanitize-script.test.ts` 真跑比对），且 `npm pack` 不含它（`files` 里没有 `scripts`）。
- `preflight.args`、`calls[].result`、`checks[].message` **原样保留**。如果 args 本身含凭证，
  这份共享版同样不能外发——那正是"不猜"的代价，见 `removed-fields.md` 的 "Kept on purpose"。
- 若保留区里出现**绝对路径**（例如 args 里带了一个目录），导出会**直接失败**并点名那个字段
  （exit 4，"the export still carries a local absolute path at …"）。这是有意的 fail-closed：
  先决定这个字段该不该进共享版，**不要**为了过门禁去删清单行或放宽策略。
- `trace.jsonl` 不在导出里；要附原始 trace，先自己审一遍它的 `params`。
- `sanitize` 退出码：0 写好并读回通过 / 2 写前拒绝（用法、读不到、不是 ReportV2、V1 输入、拒绝覆盖）/ 4 写入或读回失败。
  它不联网、不写工单（`test/guards/no-real-dispatch.test.ts` 对 `src/**` 全域扫描网络与子进程原语）。

## 8. 常见误用

1. **把模拟 PASS 当成真实执行授权。** PASS 只证明这条场景里的不变量成立，不证明真实工作流跑得通，
   也不能替代独立审查；真实恢复实验另有隔离与人工批准流程，见 `docs/recovery-approval.md`。
2. **把 exit 0 当成"工作流已修好"。** 缺陷版场景 `expect: VIOLATION` 复现成功也是 exit 0，
   它说的是"这个缺陷仍然能复现"，要判断修复是否生效请看修复版场景（独立场景、独立报告）。
3. **把目标脚本的失败当成 VIOLATION。** 见 §4：执行边界与判定是两层。要判违规就写 check。
4. **用相对路径或依赖 shell 当前目录。** 场景路径必须绝对；`--cwd` 必须显式给
   或由场景 `context.cwd` 声明，绝不回退到 `process.cwd()`。
5. **指望它去真实跑一遍。** 它永远不派发真实子代理/模型/工具/worktree/host command；
   想要的能力没建模就只有 UNSUPPORTED，不会"空跑成功"。
6. **手改 report.json 让它变绿。** 断言放不放宽要在场景里改；报告是证据，改证据不改变判定。
7. **默认为共享就会自动脱敏。** 不会。要共享就显式 `sanitize`，并接受 `removed-fields.md` 里写明的保留项。
8. **把 `summary.md` 当成完整证据。** 它不复制 task 与 call params；完整证据在 `report.json` + `trace.jsonl`。

## 9. 门禁与延伸阅读

```bash
npm run gate       # build + check + test + check:deep（knip、循环依赖）
npm test           # node:test（Node 24 原生类型剥离）
npm run typecheck  # tsc -p tsconfig.json && tsc -p tsconfig.strict.json
npm run catalog:index  # 重建 scenarios/catalog/catalog.index.json（§12.3）
npm run catalog:check  # 校验已提交索引（§12.4）
npm run gate:repeat    # 连跑 N 次 gate（默认 3），任一次退出码或计数不同即具名非零（#70）
```

- 术语真源：`CONTEXT.md`；集成与交付裁决：OneDev `pi-workflow-simulator#7`；
  运行时保真边界：`#4`；判定与不变量：`#6`。
- 承接来源与许可证：`docs/vendor-manifest.md`、`docs/decisions/ADR-001-vendoring.md`。
- 端到端证据（真实退出码、报告副本、复现脚本）：`docs/evidence/B/`。
- 真实恢复场景的隔离与批准：`docs/recovery-approval.md`。

## 10. JSON v2 入口：run / validate / catalogId / case

分流只看扩展名（`src/cli/source-kind.ts`），而且**只有两条路，第二条是拒绝**：

| 输入 | 管线 | 产物 |
| --- | --- | --- |
| `.scenario.json` / `.pack.json` / `--catalog-id` | `src/cli/json-simulation.ts` `simulateJson` | ReportV2（`reportSchemaVersion: 2`） |
| 其余一切（`.ts`/`.js`/`.mjs`/`.yaml`/无扩展名/裸 `.json`） | 不读、不载、不跑：exit 2 + 具名 `scenario.unsupported-format`，消息带实际后缀 | 无 |

模块加载器（`src/cli/load-scenario.ts`）、`defineScenario` 形状校验
（`src/preflight/scenario-module.ts`）与 ReportV1 生产入口（`src/cli/simulation.ts`）都已删除：
没有默认分支，也就没有"某种后缀偷偷走了 legacy"这种事。守卫见
`test/guards/no-legacy-scenario-path.test.ts`（无动态 import、无 createRequire、scenarios 目录闭合）
与 `test/cli/unsupported-format.test.ts`（四个后缀各一条真进程负控）。

```bash
pi-workflow-simulator validate <绝对 .scenario.json> [--cwd <绝对目录>] [--json]
pi-workflow-simulator validate --catalog-id <family>/<name> [--case <case>] [--json]
pi-workflow-simulator run      <绝对 .scenario.json> [--cwd <绝对目录>] [--json]
pi-workflow-simulator run      --catalog-id <family>/<name> [--case <case>] [--cwd <绝对目录>] [--json]
```

**选择器互斥**：位置场景与 `--catalog-id` 必须且只能给一个（`src/cli/args.ts` `readFlags`）。
两个都给、都不给、`--catalog-id` 给两次都是 exit 2 的具名 usage-error，不做猜测。
Codemode 侧规则相同（`src/extension/request.ts` `readToolRequest`），因此 CLI 与工具对
“什么叫一次合法调用”只有一个定义。

### validate 的契约（与 run 不同）

`src/report/v2/validation-outcome.ts` 的 `ValidationOutcome` 没有 `verdict`、没有
`expectationMatched`、没有 `artifacts`：**校验通过不等于模拟 PASS**，类型上就写不出来。

| 退出码 | status | issues | 含义 |
| --- | --- | --- | --- |
| 0 | `valid` | 空 | 字节可读、严格 schema/语义通过、谓词可编译、cwd 与 target 摘要前置通过 |
| 2 | `invalid` | ≥1 条 | 用法错误或场景被拒；每条带 `code/kind/message/pointer`，有位置时带 `line/column` |
| 4 | `invalid` | 空 | **校验器自身故障**（不伪装成普通 invalid，更不伪装成 PASS） |

这张表由 `validateValidationOutcome` 机器检查：测试对同一个 outcome 直接跑它，
退出码 4 且 issues 为空这一行因此不是一个约定，而是一条断言。

### catalogId、case 与 catalog.index.json

`catalogId` 只用于固化目录，草稿仍然只能走绝对路径。**索引每项都带 `case`**
（契约 #43 §2 对交付契约 #45 §3 三字段形态的增量修订）：单场景 `case=meta.name`，
pack 每个 carrier case 一行 `case=case.name`，多行共享同一 `path` 与 `sha256`。

```text
{
  "indexVersion": 1,
  "contractVersion": 2,
  "scenarios": [
    { "reference": "workflow-closeout/one", "path": "scenarios/catalog/workflow-closeout/one.scenario.json", "sha256": "…", "case": "one" },
    { "reference": "workflow-closeout/carrier", "path": "scenarios/catalog/workflow-closeout/carrier.pack.json", "sha256": "…", "case": "passing" },
    { "reference": "workflow-closeout/carrier", "path": "scenarios/catalog/workflow-closeout/carrier.pack.json", "sha256": "…", "case": "failing" }
  ]
}
```

约束与解析（`src/catalog/*`）：

1. `path` 必须是包内 POSIX 相对路径、落在 `scenarios/catalog/` 下、以 `.scenario.json` 或 `.pack.json` 结尾；
   **effective reference**（单场景 `reference`，pack `packCaseReference(family, carrier, case)`）与 `(path, case)` 均唯一。
2. `catalogId=<family>/<name>` 寻址单场景；`catalogId=<family>/<carrier>--<case>` **内嵌 case**，
   直接寻址一个 carrier case。选择规则由 A3 的 `selectScenarioCase` 单点实现：
   - 内嵌 case + 显式 `--case` ⇒ `duplicate-case-selection`（不覆盖、不静默取一）；
   - pack 没给 case ⇒ `case-required`；单场景给 case ⇒ `case-not-allowed`；未声明的 case ⇒ `unknown-case`。
   这些是**调用**错误（usage），与「文件有问题」的 issues 分开呈现。
3. 运行时**再复核**（`verifyCatalogSnapshot(entry, identity)`）：实际字节的 sha256 必须等于索引记录的摘要；
   文档 `meta` 派生的 reference 必须等于**该行自己那个 case** 承诺的 reference；`sourceKind` 必须是 `catalog`。
4. 任一不符 ⇒ exit 2 的 `preflight-refused`，零 launch、零报告。

**索引只是发现手段，不是内容真源**：文件改了但索引没重建 ⇒ 运行失败关闭，而不是拿旧索引去
模拟新字节。索引由 `buildCatalogIndex` 从真实字节构建（重复 effective reference 是提升冲突，不是「先到先得」）。

生成与校验都是仓库命令，写法与退出码见 §12.4 与 §12.5：

```bash
npm run catalog:index   # 写 scenarios/catalog/catalog.index.json
npm run catalog:check   # 校验已提交索引仍描述这些字节
```

## 11. ReportV2：身份、目录与 sanitizeV2

新运行**只**写 **ReportV2**（`src/report/v2/*`）：自 `pi-workflow-simulator#68` 的硬切换起，`.ts`/`.js`/`.mjs` 输入一律
exit 2 + `scenario.unsupported-format`，不存在会写 ReportV1 的运行路径。旧的 ReportV1 只是**历史证据格式**，
由 `scripts/legacy/sanitize-report-v1.mjs` 独立清洗；两个 `reportSchemaVersion` 不同，任一校验器都拒绝另一版。

### 身份五元组

`scenario = {path, contractVersion: 2, sha256, sourceKind, reference}`：

- `path` 是 realpath；`sha256` 是**内容身份**（内容 sha 就是修订，没有自报的 revision 字段）；
- `sourceKind` 由 realpath 推导（draft / catalog），文档不能自报；
- `reference` 只能由已校验的 `meta` 派生。

`report.scenario` 与 `preflight.scenario` 必须是**同一个对象深等**（`src/report/v2/validate.ts`）；
构建期还会用文档 `meta`、realpath profile、preflight 的 target 与布局五段交叉复核
（`src/report/v2/build.ts` `checkIdentity`），任一处不一致都是 exit 4 的 `report-failed`。

### 产物目录

```text
.pi/artifacts/runs/<sourceKind>/<scenario-ref-slug>/<scenarioSha256>/<targetSha256>/<run-id>/
```

五段各自防一种混版：草稿与固化同字节不共目录；同名不同 family 不共目录；改字节即换目录；
换目标即换分支；并发两次运行各自 run-id。布局只有 `reportLayoutV2` 一个组装点，
写后读回会**用落盘报告自身的身份重新推导一遍布局**并要求相等。

读回只核对内存身份与落盘报告，**不重读场景文件**：运行结束后磁盘再改，不能反过来作废已经
发生的这次运行的证据。

### sanitizeV2

“pi-workflow-simulator sanitize” 按报告自身声明的 `reportSchemaVersion` 分版本：

- V1 报告 → 原来的标记式导出（`[removed: ...]`），字节不变；
- V2 报告 → `sanitizeV2`：**删除**而不是标记（`src/report/v2/sanitize.ts`）。删 `scenario.path`、
  `target.path`、`preflight.cwd`、`preflight.agents[].path`、整个 `artifacts` 块与
  `calls[].params.task`；保留 `contractVersion/sourceKind/reference/sha256`、`target.sha256`、
  predicate registry digest、verdict 与 expectation。
- 副本没有 `reportSchemaVersion`，所以 `validateReportV2` 拒绝它；删除清单与文档是双向对账的
  （`validateSanitizedReportV2`），且副本里不允许残留任何本地绝对路径。
- 不可逆：连文件名都不留（V1 的 `local-path-basename` 标记会留 basename），唯一的回指是原报告的
  sha256 单向摘要。

## 12. 作者指南：草稿 → 固化 → 发布

本节只写**本仓现在就能跑**的步骤，每条都在代码里有对应物。术语见 [CONTEXT.md](../CONTEXT.md)，
生命周期裁决见 OneDev `pi-workflow-simulator#40`，归族与 case 见 `#43`。

### 12.1 草稿写在哪、怎么写

| 事实 | 依据 |
| --- | --- |
| 草稿路径 `scenarios/drafts/<incident>/<session>/<name>.scenario.json`，三段都必须是 kebab-case | `src/drafts/layout.ts` `resolveDraftLocation` / `classifyDraftSegment` |
| 覆盖前把旧字节归档成 `revisions/<name>.<oldSha>.scenario.json`，归档用 `open wx`，永不覆盖 | `src/drafts/write.ts` `writeDraftScenario` |
| 新 current 先写同目录 staging，再 `rename` 原子替换 | `stagingPathFor`（`src/drafts/layout.ts`） |
| 同字节写入是 no-op（`mode: "unchanged"`），不产生空 revision | `DraftWriteMode`（`src/drafts/types.ts`） |
| 只接受 `.scenario.json`；symlink、`..`、越界段、非普通文件都是具名拒绝 | `DRAFT_REFUSAL_CODES` 十个码（`src/drafts/types.ts`） |
| 写入器**不判断文档是否合法**：它只负责字节与目录，合法性是 `validate` 的事 | `src/drafts/index.ts` 文件头 |
| 内容 sha 就是修订号，没有自报 revision 字段 | 身份 `#42` §1；`sha256OfBytes`（`src/drafts/digest.ts`） |
| 读取侧可读 current 或指定 revision | `readDraftScenario` / `readDraftRevision`（`src/drafts/read.ts`） |

### 12.2 草稿与固化共用 Schema，但**不是**同一个 profile

profile 由 realpath 推导，文档不能自报（`src/scenario/json/profile.ts` `deriveScenarioProfile`）：

| 目录 | sourceKind | Schema | 额外要求 |
| --- | --- | --- | --- |
| `scenarios/drafts/` | `draft` | `schemas/v2/scenario.draft.schema.json` | 无 source/teeth/reviewRef 要求 |
| `scenarios/catalog/` | `catalog` | `schemas/v2/scenario.catalog.schema.json` | 必须带 `meta.source`、`teeth`、`reviewRef` |

所以「在草稿目录里 `validate` 通过、搬进 catalog 目录就过不了」是**预期**的：它说的是还没补齐
固化要求。`validate` 与 `run` 用同一个 profile（`src/cli/validate.ts` `validateScenario`），
没有「作者侧宽松、运行侧严格」的第二套。

### 12.3 固化：把字节搬进 catalog，再重建索引

```bash
cp scenarios/drafts/<incident>/<session>/<name>.scenario.json \
   scenarios/catalog/<family>/<name>.scenario.json
npm run catalog:index        # 从真实字节重建索引
npm run catalog:check        # 用同一份校验确认索引仍描述这些字节
```

- 索引由 `buildCatalogIndex` 构建、`renderCatalogIndex` 渲染、`writeCatalogIndex` staging+rename
  原子写入（`src/catalog/{build,write}.ts`）；构建**拒绝时不写**，所以坏文档不会把好索引换成空索引。
- 一个 `.pack.json` 的每个 carrier case 一行，多行共享同一 `path` 与 `sha256`（契约 `#43` §2）。
- 索引只登记 `scenarios/catalog` 下的文档（`catalogDocuments`，`src/catalog/documents.ts`）。

### 12.4 索引的四个具名失败，和一条反证

`npm run catalog:check` 读已提交索引，用运行时的同一个解析器（`parseCatalogIndex`）校验文档形状，
再对每一行用 A3 的编译器重算身份并交给 `verifyCatalogSnapshot`：

| 场景 | code | 判据 |
| --- | --- | --- |
| 同一 effective reference，或同一 `path`+`case` 重复 | `duplicate-selector` | `src/catalog/document.ts` |
| 路径不是包内 catalog 相对路径（绝对、反斜杠、`..`、空段、不在 `scenarios/catalog/` 下） | `invalid-path` | 同上 + `resolveEntryPath` 二次词法保护 |
| 文档 `meta` 派生出的 reference 与该行承诺的不符 | `invalid-value` | `verifyCatalogSnapshot`（`src/catalog/verify.ts`） |
| 行里登记的实际字节 `sha256` 与索引不符 | `invalid-value`（消息同时给出两个摘要） | 同上 |
| catalog 里有文档但索引没有对应行 | `missing-required` | `verifyCatalogIndex`（`src/catalog/integrity.ts`） |
| 索引行指向不存在的文件 | `unreadable-source` | 同上 |

**反证：草稿改字节不需要重建索引。** 索引域是 `scenarios/catalog`，草稿不在域内；
`test/catalog/catalog-integrity.test.ts` 直接改草稿字节，然后断言索引字节**没变**、
`verifyCatalogIndex` 仍通过、而草稿管线（`compileScenarioCase`）读到的 `sha256` 是新字节的。
同一个改动发生在 catalog 目录下则必然失败关闭 —— 这两半合起来才是「索引只索引固化资产」。

### 12.5 两条命令的退出码

| 命令 | 0 | 1 | 2 |
| --- | --- | --- | --- |
| `npm run catalog:index` | 已写入（stdout 给路径与行数） | 构建拒绝：stderr 每行 `- <code> <pointer>: <message>` | 用法错（子命令/参数） |
| `npm run catalog:check` | 索引与字节一致 | 同上 | 同上 |

两条命令都接受 `--root <package-root>`，用来校验**另一个包根**（例如提升 worktree）：

```bash
npm run catalog:check -- --root /abs/promotion-worktree
```

命令实现在 `src/catalog/command.ts`：`runCatalogIndexCommand` 只返回 `{exitCode, stdout, stderr}`
（可测的纯值），`catalogIndexScript` 负责打印并设置 `process.exitCode`。包根默认取调用者的包根，
**不**从这里扩散到 `run`/`validate`：模拟入口仍然只认 `--cwd` 或场景 `context.cwd`。

### 12.6 什么东西会进发布包

| 方向 | 内容 |
| --- | --- |
| 进包 | `dist/`、`schemas/v2/`、`scenarios/catalog/`、`README.md`、`CHANGELOG.md`、`LICENSE`，以及 npm 强制携带的 `package.json` 与 `bin/` |
| 不进包 | `scenarios/drafts/`、`scenarios/candidates/`、`artifacts/`、`scratch/`、`test/`、`src/`、`scripts/`、旧 TS 事故场景（`scenarios/r*/**.ts`），以及 `docs/` 下的一切（包括本文）|

发布清单的唯一事实源是 `package.json` 的 `files`；`test/extension/package-entry.test.ts` 把这份清单
逐项钉住，`test/catalog/release-assets.test.ts` 用两次真实 `npm pack --dry-run --json` 量它。
两者改一处就必须同时改另一处 —— 这也是为什么本文虽然不进包，仍然是作者的第一入口。

依据是 `package.json` 的 `files`；测量是两条真实 `npm pack --dry-run --json`：真实树
（`test/catalog/release-assets.test.ts` 的正负两向）和用**同一份 manifest** 搭的 staged 包
（证明 `scenarios/catalog` 一旦有内容就随包发布）。`test/extension/pack-manifest.test.ts`
对同一事实另有一条独立断言。

## 13. R9-R13 载体（pi-workflow-simulator#67）

R9-R13 的 27 个 authored `.ts` 文件（C0 冻结提交 `13229c7` + R10 的共享定义）已迁成 **12 份载体 /
25 条 case**，全部落在两个新族里。归族判据是契约 #43 §3：family 只描述失效机制，carrier 只描述
逻辑目标载体，只有同 family+carrier+targetSha+相同 args 才同 pack。

| 族 | carrier | case | 目标脚本（包根相对） | 机制 |
| --- | --- | --- | --- | --- |
| `round-loop-gating` | `loop`（pack） | 13 | `scenarios/catalog/round-loop-gating/targets/p5-w5-loop.js` | 有界轮次循环靠机器可读声明块（fenced block / YAML frontmatter / `STATE=` 行）判读 |
| `round-loop-gating` | `loop-resume-rounds` | 1 | 同上 | 续跑：判词按**文件路径**移交，报告路径单源派生 |
| `governed-lane-barrier` | `governed-lane`（pack） | 2 | `scenarios/catalog/governed-lane-barrier/targets/governed-lane.js` | lane 串行硬屏障 + 有界修复轮 |
| `governed-lane-barrier` | `clean-pass-r1` / `worker-fails-barrier` | 1 / 1 | 同上 | 修复轮 runTag 改名仍两次派发；throw 建模下屏障不失效 |
| `governed-lane-barrier` | `clean-pass-2` / `clean-pass` / `bounded-rounds-r3` | 1 / 1 / 1 | 同上 | 派发形状：票号/自身 cwd/自身门禁/宿主点名命令 |
| `governed-lane-barrier` | `clean-pass-3` / `hardening-r1` / `resume-guard-r2` / `worker-fails-barrier-2` | 1 / 1 / 1 / 1 | 同上 | 同上 + 派发不带 `model`；修复项逐条进任务书 |

运行任一条（判定与 §4 同义，产物是 ReportV2）：

```bash
pi-workflow-simulator run --catalog-id round-loop-gating/loop--stall --cwd /abs/project
pi-workflow-simulator run --catalog-id governed-lane-barrier/resume-guard-r2 --cwd /abs/project
```

四件机器可核对的事实（都由 `test/scenario/r9-r13-pack*.ts` 实测，不靠本文声明）：

1. **断言 census 双向**：每个 case 的 JSON check 名 = TS check 名或 `<ts>/<aspect>`；少一条是丢断言，
   多一条是发明断言。目录对账连两个 `definition.ts` 共享模块一起算，27 个文件不多不少。
2. **四轴差分**：25 条腿各自双跑（TS 模块 vs JSON case），比较 `execution.outcome`、launch 轨迹
   （`key@occurrence` + 每个 launch 的 params）、`verdict`、失败集（两侧都显式断言为空）。
3. **teeth**：每条 case 至少一条控制，指向 `witnesses/` 里已发布的变异见证，回执在 `teeth/`；
   重生时必须仍是 `VIOLATION` 且失败集精确等于声明集，见证字节在运行前后不变。
4. **provenance**：每份 carrier 一份 `provenance/<carrier>.json`，`authoring.sha256 == target.sha256`
   （R9-R13 无 re-anchor，与 R14/R15 的分级保全口径一致），`recordedBy`/`evidence`/决策票可机读。

**历史边界**：`scenarios/r9/`、`scenarios/r10-aether536/`…`scenarios/r13-aether553/` 里的 TS 模块是
**历史证据**——差分读它们、溯源引用它们，但生产不把 TS 场景当入口。ESM 加载机制本身的退役属硬切换票
（`pi-workflow-simulator#36` 由 C5 闭合），不是本迁移的一部分。
