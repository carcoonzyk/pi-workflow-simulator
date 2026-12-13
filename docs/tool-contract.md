# 工具契约（两叶共用）

`simulate_workflow` 与 `validate_workflow_scenario` 的**输出与错误契约单源说明**
（pi-workflow-simulator#116，决策 #113）。两个叶问的是两个问题——「重放并判定」与「文档校验、不执行」——但它们
对调用方的承诺只有一套：同一个退出码语义、同一条 `isError` 派生规则、同一种 `details` / `structuredContent` 分工。

本文不写口号：每一行都对应一份代码，`test/docs/tool-contract.test.ts` 反向逐条对账（文档少写一个退出码、多写一个
类别、把 `details` 写胖一圈，都会红），`test/extension/contract.test.ts` 则在真实运行上测量同一批事实。

## 1. 五个退出码

| 退出码 | 类别 | isError | 语义 |
| --- | --- | --- | --- |
| 0 | expectation-matched | 否 | 重放完成，判定与场景期望一致（`PASS`/`VIOLATION` 都可能，期望说了算） |
| 1 | expectation-unmatched | 否 | 重放完成，判定与场景期望不一致；**这是一次成功的模拟**，不是工具失败 |
| 2 | usage-error, preflight-refused | 是 | 什么都没跑：调用本身不成立（两个选择器/都没有/相对路径），或预检按名拒绝（输入字节、目录、目标摘要） |
| 3 | unsupported | 否 | 跑到了没有建模的能力，`UNSUPPORTED` 是判定而不是故障；场景期望它命中时仍是 `expectationMatched: true` |
| 4 | simulation-error, report-failed | 是 | 没有可信证据：runner 故障或校验器自身失败（`simulation-error`），或判定成立但证据落不了盘（`report-failed`） |

五个码不是手写清单：`SIMULATION_EXIT_CODES` 由类别表（`CATEGORY_EXIT_CODES`）派生，所以一个没有任何类别
产生的码不会出现在 schema 里，一个新增的类别也自动进入词表。

## 2. 每个叶广告哪些退出码

| 叶 | 退出码枚举 | 输出 schema 单源 |
| --- | --- | --- |
| simulate_workflow | 0, 1, 2, 3, 4 | `STRUCTURED_OUTCOME_FIELDS` + `OUTCOME_FIELD_SCHEMAS`（`src/extension/schemas.ts`） |
| validate_workflow_scenario | 0, 2, 4 | `VALIDATE_OUTCOME_FIELDS` + `VALIDATE_FIELD_SCHEMAS`（同一模块） |

validate 只广告它真能产生的三个码（`VALIDATION_EXIT_CODES`）：它没有判定，也就不会有 1 和 3。

## 3. `isError` 派生规则

`isError` 只由退出码派生：**退出码 ∈ {2, 4} ⇒ `isError: true`**，其余（0 / 1 / 3）⇒ `false`（`FAILING_EXIT_CODES`
是这条规则的唯一词表，`isFailingExitCode()` 是唯一实现）。判据不是「好不好看」，而是**有没有调用方可用的答案**：

- 退出 2 没有任何运行发生，退出 4 没有可信证据 ⇒ 调用方应当拿到一个失败的工具调用；
- 退出 1 的 `VIOLATION` 是模拟的**成果**（精确复现一个已知缺陷时它就是期望的答案），把它标成工具失败会让
  「复现成功」和「工具坏了」变成同一件事；
- 退出 3 的 `UNSUPPORTED` 是建模边界的事实，不是故障。

validate 叶另有一条自检：`validateValidationOutcome()` 发现自身产物不一致时同样 `isError: true`，文本点名问题。
这一条是「校验器不许自欺」，不改上面按退出码的规则。

## 4. `details` 与 `structuredContent` 的分工

| 叶 | details 字段 | 省略字段 |
| --- | --- | --- |
| simulate_workflow | outcomeCategory, exitCode, verdict, expectationMatched, scenarioIdentity, artifacts, message | issues, failedChecks, faultCodes, checks, calls |
| validate_workflow_scenario | status, exitCode, scenarioIdentity, message | issues |

- **`structuredContent` = 代码读的完整载荷**：闭合 schema（`additionalProperties: false`）、字段表派生、字段
  全集都由 `closedOutputSchema()` 从同一份字段表生成，Codemode 脚本按字段读，不解析自然语言。
- **`details` = UI 廉价渲染**：同一张字段表**减去诊断明细**。`details` 不是第二个事实源——它是同一份事实的投影，
  由 `makeDetails()` 一处生成；两个叶、每条分支（用法错误、预检拒绝、真实运行）都走这一个函数。
- 省略项按名登记（`SIMULATION_DETAILS_OMITTED` / `VALIDATE_DETAILS_OMITTED`），因此**字段表加项而 details
  漏项是类型错**（投影是「表减省略项」的映射类型），不是运行时静默变薄。
- 省略的判定标准是「谁读」：`issues` / `failedChecks` / `faultCodes` / `checks` / `calls` 是报告与诊断的细节，
  要放进模型上下文时应该指向 `artifacts.reportPath`，而不是把整段轨迹塞进工具结果。

## 5. `faultCodes` 与「故障类」

| 事实 | 取值 |
| --- | --- |
| 故障类（faultCodes 可非空） | simulation-error, report-failed |
| 故障类之外 | faultCodes 恒为空（faultCategoryViolation 为 null 才允许出载荷） |

`faultCodes` 来自内核（`pi-subagents` 的 runner fault），本仓不封闭它的取值——封闭责任交给已 enum 的
`outcomeCategory`。机器可判的对应是单向实例断言 + 双向类断言：

- **实例**：`faultCodes` 非空 ⇒ `outcomeCategory` ∈ 故障类。反向不逐例成立：一次干净的 exit-4（`crashed()`、
  check error、watchdog 超时）没有 fault code，把「有故障类就必须有 fault code」当断言会冤枉它。
- **类**：故障类 = 退出码 4 的两类（`FAULT_OUTCOME_CATEGORIES` 由退出码派生）；每个成员都有**真实带 fault 的
  产生者**，故障类之外的任何真实运行都 `faultCodes: []`。这条由 `test/extension/contract.test.ts` 用五个
  exit-leg 加一次落盘失败的实跑做双向对账，不是靠举例。

## 6. 单源位置

| 事实 | 单源位置 |
| --- | --- |
| 类别词表与退出码表 | src/report/outcome.ts:28 |
| 退出码词表（派生） | src/report/outcome.ts:72 |
| isError 词表 | src/report/outcome.ts:79 |
| isError 派生（唯一实现） | src/report/outcome.ts:85 |
| 故障类（派生） | src/report/outcome.ts:97 |
| 故障类断言 | src/report/outcome.ts:113 |
| simulate 载荷字段表 | src/extension/schemas.ts:67 |
| validate 载荷字段表 | src/extension/schemas.ts:114 |
| validate 退出码词表 | src/report/v2/validation-outcome.ts:30 |
| details 省略项（两个叶） | src/extension/details.ts:30 |
| details 渲染器（字段表的投影） | src/extension/details.ts:41 |
| details 投影（唯一入口） | src/extension/details.ts:70 |
| 两叶的 details 调用点 | src/extension/tool.ts:111 |

两叶的参数层同理：选择器（`scenario` 与 `catalogId` 互斥）、`case`、`context.cwd` 只在一处声明，互斥由
`readToolRequest()` 强制——而不是靠 schema 的 `oneOf` 让宿主的校验失败变成一次无结构的工具错误。
