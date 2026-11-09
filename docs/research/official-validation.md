# 官方校验整合：不绕过 model-only 边界复用 validate（pi-workflow-simulator#5）

> 工单：pi-workflow-simulator#5（wayfinder / research）
> 上游地图：pi-workflow-simulator#1
> 状态：完成（§0–§6）

## 0. 结论摘要（TL;DR）

- **model-only 是宿主内核级硬边界，不是约定**：Pi 在构造可调用集合时按 exposure 过滤，`model-only` 永不进入 `ctx.tools` / `ctx.executeTool()` / Codemode 的沙箱工具表。任何"想办法调通它"的方案都等于改宿主语义，本报告不采纳。
- **官方校验早已存在模型侧入口**：`subagent({ action: "validate", workflow: true | <path> })` 就是官方只读校验动作（`docs/tool-reference.md:15`），它挂在 model-only 的 `subagent` 工具上，因此**只能由模型发起**。这是"两步模型校验"方案的现实基础。
- **校验核心是纯函数**：`validateWorkflowScript(script, options)`（`src/workflows/scripted-workflow.ts:1937`）同步、无 ctx、无 Worker、无文件 IO，唯一外部依赖是 `acorn` 解析器（由 `createRequire(import.meta.url)` 解析）。已在隔离探针中实证可脱离 host 直接调用。
- **但该纯函数没有 package export**：`package.json` 的 `exports` 表（16 个条目）不含任何 workflow 校验入口，`src/api/*.ts` 也没有转发。所以"独立只读 validate_workflow codemode 工具"（方案 A）**在拿到公开 API 之前无法在不复制私有校验器的前提下实现** —— A 事实上依赖 B。
- **agent 维度还有第二个缺口**：agent 名验证依赖 `discoverAgents()`（`src/agents/agents.ts:3089`），而 `src/api/agents.ts` 只公开**注册**能力，没有任何 discovery 出口。
- **裁决（建议）**：短期以 **方案 C（两步模型校验）+ scriptDigest 绑定 + `verified: "attested"` 标记** 落地 v0.1；中期向上游提 **方案 B（新增 `./workflow-validation`，理想情况再加 `./agent-discovery`）**；B 落地后方案 A 才作为纯转发消费者存在。详见 §4。

## 1. 事实基线：model-only 边界究竟是什么

### 1.1 宿主定义

`ToolExposure` 是五值联合：`"direct" | "model-only" | "codemode" | "deferred" | "hidden"`（`dist/core/extensions/types.d.ts:395`）。官方对 `model-only` 的定义原文：

> `model-only`: declared to the model while active, **never callable**. Use it for orchestrating or asking the user.（`dist/core/extensions/types.d.ts:385-387`，同义于 `docs/extensions.md:270`）

"Callable" 在官方文档里有唯一定义：**能被其他工具通过 `ctx.executeTool()`（即 `ctx.tools`）调用的**（`docs/extensions.md:267`）。

### 1.2 内核实现：过滤发生在"可调用集合"的构造处

```js
// dist/core/agent-session.js:1160-1170
/** Tools callable through ctx.executeTool(): the active `direct` tools and every registered
 *  `codemode` or `deferred` tool. */
_getCallableTools(active = new Set(this.getActiveToolNames())) {
    return [...this._toolRegistry.values()].filter((tool) => {
        const exposure = this._getToolExposure(tool.name);
        return exposure === "codemode" || exposure === "deferred"
            || (exposure === "direct" && active.has(tool.name));
    });
}
```

`model-only` 不在三个分支里的任何一个 ⇒ 恒被排除。这个集合同时喂给两处：

1. `ctx.executeTool()` 的嵌套调用执行器：`_executeNestedToolCall` → `NestedToolCallRunner({ getTools: () => this._getCallableTools() })`（`dist/core/agent-session.js:387-401`）。
2. Codemode 沙箱的工具表：`const callable = ctx ? getCodemodeCallableTools(ctx.tools) : []`（`dist/extensions/codemode/execute.js:448`），脚本里每次 `tools.<name>(...)` 最终走 `ctx.executeTool(tool.name, args, ...)`（`execute.js:468`）。

结论：Codemode 脚本**没有**任何旁路能看见 model-only 工具 —— 不是"没注册"、不是"没激活"，而是它压根不在喂给沙箱的数组里。`ALL_TOOLS` / `searchTools()` / `describeTool()` 全部建立在同一份 `ctx.tools` 之上。

### 1.3 pi-subagents 为什么选择 model-only

```ts
// src/shared/extension-context.ts:3-9
/**
 * Declares a tool to the model but keeps it out of codemode scripts and other `ctx.executeTool()`
 * callers. These tools need model-issued calls: nested calls hide their progress, block the script
 * on supervisor replies, and drop `terminate`.
 */
export const MODEL_ONLY_TOOL = { exposure: "model-only" } as const;
```

`subagent` 工具正是 `...MODEL_ONLY_TOOL` 展开注册（`src/extension/index.ts:746-748`）。三条理由是**语义性**的而非安全性的：嵌套调用会隐藏进度、让脚本阻塞在 supervisor 回复上、丢失 `terminate`。这意味着即使有人把 exposure 改成 `codemode`，得到的也是"能调用但行为残缺"的 `subagent`，而不是可用的编排原语 —— 这正是本报告把"改 exposure"列为红线的原因（§5）。

### 1.4 由此得到的可行集合

| 想要的集成形态 | 是否越过 model-only 边界 | 可行性 |
| --- | --- | --- |
| Codemode 工具里 `ctx.executeTool("subagent", {action:"validate"})` | 是（被内核过滤，调用必失败） | ❌ |
| Codemode 工具里自己实现/复制校验器 | 否，但**冒充官方** | ❌（工单明文禁止） |
| Codemode 工具里 import 官方纯函数 | 否 | ✅ 但需要公开 export（当前没有） |
| 模型先 `subagent({action:"validate"})`，再调模拟器 | 否 | ✅ 立即可行，证据需自证 |

## 2. validateWorkflowScript 的真实依赖与契约

### 2.1 位置与可见性

- 定义：`src/workflows/scripted-workflow.ts:1937`（该文件 2742 行）。
- 内部调用方：`src/runs/foreground/subagent-executor.ts:5551`（`action:"validate"` 分支）与 `:5591`（真实启动前的准入校验）。
- **公开可见性：无**。`package.json` 的 `exports` 只有 16 个条目：`.`, `./background-work`, `./external-job-provider`, `./external-runs`, `./agents`, `./inspectors`, `./delegation`, `./capability-ceiling`, `./workflow-resources`（该子路径只转发 `registerWorkflowResource`，见 `src/api/workflow-resources.ts:1-6`）, `./required-child-extensions`, `./preflight`, `./control-channel`, `./intercom-bridge`, `./child-tool-plan`, `./shared-types`, `./project-panes`。没有 workflow 校验子路径，`src/api/` 下也没有转发文件。
- 包本身 `"private": true`，不是 npm 发布物；所谓"公开 API"指的是 exports 子路径契约，供同仓/本地消费者 import。

### 2.2 输入

```ts
// src/workflows/scripted-workflow.ts:1937
validateWorkflowScript(script: string, options: WorkflowScriptValidationOptions = {}): WorkflowScriptValidationResult

interface WorkflowScriptValidationOptions {
  maxSubagentSpawnsPerRun?: number;
  /** Returns why launch-time resolution would reject this literal child agent name. */
  agentNameError?: (name: string) => string | undefined;
}
```

- `script` 是**工作流语句体**（不含外层函数），内部被包进 `(async () => { ... })()` 再交给 acorn（`:1944`），`sourceType: "script"`、`ecmaVersion: "latest"`、`locations: true`。
- 两个 option 都是**注入式**：校验器自己不查配置、不发现 agent、不读 settings。`maxSubagentSpawnsPerRun` 由宿主 config 解析后注入；`agentNameError` 是回调（见 §2.5）。
- 官方 `validate` 动作在调用前还会用启动路径同一套归一化处理 `args`，把 args 错误合并进 errors（`subagent-executor.ts:5550-5556`）。也就是说"官方 validate 结果" = 脚本静态校验 + args 形状校验；`preflight` 仅原样回显（`buildWorkflowValidationResult`，`:2997-3012`）。

### 2.3 输出 / 返回结构

```ts
interface WorkflowScriptValidationResult {
  ok: boolean;
  errors: { message: string; line?: number; column?: number;
            kind?: "spawn-budget" | "agent" }[];
  warnings?: { message: string; kind: "dynamic-spawn-count" }[];
}
```

- `line/column` 相对**用户脚本**：解析失败时 `line: Math.max(1, loc.line - 1)`、`column: loc.column + 1`（`:1946-1955`）。
- errors 按 (message, line, column) 去重（`:2041-2043`）。
- 三种 `kind` 语义不同：`spawn-budget` 与 `agent` 是**启动阻断**级（executor 只把这两类当阻断，`:5592-5595`），普通 errors 仅在 publicExecution 模式下阻断；`warnings` 只属于 `validate` 动作，真实启动不重复报（`:5596-5597`）。
- 官方 `validate` 动作的传输形态：`content: [{type:"text", text: JSON.stringify(validation)}]`，`ok === false` 时附 `isError: true`（`buildWorkflowValidationResult`，`:2997-3012`）。

### 2.4 实际依赖（含深链依赖）

静态阅读 + 隔离探针双证据：

1. **唯一第三方依赖是 `acorn`**，通过 `requireFromPackage = createRequire(import.meta.url)` 解析（`:26`），入口解析在 `resolveWorkflowParserEntry()`（`:2057-2076`），带一条 Bun 单文件二进制 manifest 回退。`acorn@8.18.0` 在 `dependencies` 而非 devDependencies，消费者 import 时能正常解析到。
2. **模块顶层还 import 了** `node:fs / node:module / node:path / node:worker_threads`，以及 `parallel-utils.ts`、`host-step-status.ts`、`acceptance.ts`、`host-command.ts`、`shared/types.ts`。这些是**同文件运行期（Worker 沙箱）**用的，`validateWorkflowScript` 自身不触碰；但"import 这个模块"≠"import 一个纯函数"——这是方案 B 的真实耦合面（§3）。
3. **无 host 依赖**：函数体不出现 `ctx`、`ExtensionAPI`、`pi.*`、`Worker` 构造、`readFileSync` 调用。

**隔离探针（仅证明纯函数性，非集成路径）**：`/mnt/tmp/wfs-probe/probe.mjs` 用 pi-subagents 自带的 jiti 直接加载该 TS 模块后调用：

```text
valid* exports: [ 'validateWorkflowScript' ]
GOOD:    {"ok":true,"errors":[]}
BAD:     {"ok":false,"errors":[{"message":"workflowScript does not support nested async functions. ...","line":1,"column":1}]}
AGENT:   {"ok":false,"errors":[{"kind":"agent","message":"runs.all item: Unknown agent 'scout'.","line":1,"column":46}]}
BUDGET0: {"ok":false,"errors":[{"kind":"spawn-budget","message":"workflowScript statically requires child launches 'a'; minimum required: 1; configured: 0."}]}
EMPTY:   {"ok":false,"errors":[{"message":"workflowScript must not be empty."}]}
```

即：**校验核心无需 Pi 宿主即可完整工作**，缺的只是"允许被 import"的契约。

### 2.5 agent 名验证

agent 名验证**不是**校验器自带能力，而是宿主注入的回调：

- 校验器侧：`if (agentNameError) errors.push(...validateStaticChildAgents(node, agentNameError))`（`:1985`），且仅当 `runs` 绑定未被脚本重新赋值（`invalidatesRunsBinding`，`:1977-1979`）——重绑 `runs` 后 `runs.run(...)` 不再证明任何子代理启动，agent 检查随之关闭。
- 覆盖面：`runs.run(key, params)` 的 params、`runs.all([...])` 的每个 item、`runs.lanes([...])` 中每个静态 lane 的 `stages`（`validateStaticChildAgents`，`:1789-1813`）。**只对字符串字面量生效**，动态拼接的 agent 名不猜（`docs/tool-reference.md:15`）。
- 宿主侧：`workflowValidationOptions()`（`subagent-executor.ts:2629-2655`）用请求 `cwd` + `agentScope` 懒发现 agents，`resolveAgentName` 支持别名，失败时给 `Did you mean 'x'?`，第一条错误附带完整可用 agent 列表，disabled agent 单独措辞。

**对模拟器的直接含义**：官方校验的 agent 维度强绑定"当时的 cwd / agentScope / 已发现 agent 集合"。同一脚本在不同 cwd 下 `ok` 可以不同。任何"官方校验报告"必须连 agent 发现上下文一起留痕，否则不可复核。

## 3. 三个候选方案的证据化比较

三条方案共用的硬约束：

1. `subagent` 在新会话里**默认不声明**，要先 `subagents_enable({})` 才会出现在下一个请求上（`docs/tool-reference.md:3`，加载器见 `src/extension/tool-activation.ts:16-23`）。
2. `pi-subagents` 是 `"private": true` 的包，第三方只能以 file/link 依赖消费。
3. agent 名验证所需的**发现能力没有公开出口**：`discoverAgents()` 在 `src/agents/agents.ts:3089`，而 `src/api/agents.ts:1-12` 只转发注册（`registerAgent` / 事件式注册），exports 里也没有对应子路径。

### 方案 A：独立只读 validate_workflow codemode 工具

形态：本仓插件注册 `validate_workflow`（`exposure: "codemode"`、`readOnlyHint: true`），模型一步拿到结构化结果，CLI 共用同一实现。

**实现路径只有三条，全部要么违规要么受阻：**

| 实现路径 | 结论 | 证据 |
| --- | --- | --- |
| `ctx.executeTool("subagent", { action: "validate", ... })` | **必然失败**，工具不在 `ctx.tools` | `dist/core/agent-session.js:1163-1170`；`dist/extensions/codemode/execute.js:448,468` |
| 本仓自己实现校验器 | **违反工单禁令**（禁止复制私有校验器冒充官方） | #5 描述原文 |
| import 官方 `validateWorkflowScript` | **当前不可行**，无 export | `package.json` exports 无对应子路径；`src/api/*` 无转发 |

所以 A 的真相是：**A = B 的消费者**。B 落地前，A 唯一"能跑"的形态是深链 import `src/workflows/scripted-workflow.ts`，而这被本票明确禁止。

A 在 B 落地后的价值与代价：

- 价值：一次工具调用即得结果，无第二次模型往返；结果可带 `scriptDigest`、可缓存、CLI 与插件共用；不依赖 `subagents_enable` 的激活状态。
- 代价：与上游**函数签名/错误文案**强耦合（`errors[].message` 是面向人的字符串，上游改一句话报告的基线就漂移）；顶层 import 会连带加载 `node:worker_threads` 等运行期依赖；**agent 维度仍残缺**，除非上游同时公开 discovery。

### 方案 B：公开纯校验 API（package export）

形态：上游新增 `src/api/workflow-validation.ts` 转发 `validateWorkflowScript` 与相关类型，`package.json` 加 `"./workflow-validation"`；若要 agent 维度等价，再补 `./agent-discovery`。

- 改动面：两个文件 + 一行 exports；`files` 已含 `src/**/*.ts`，无需构建变更。同仓已有 `./workflow-resources` 这种"不加载主扩展、只暴露纯能力"的先例（`src/api/workflow-resources.ts:1-6`，`docs/extension-api.md:5-12`）——**最贴近既有设计惯例的提案**。
- 完整性上限：脚本静态校验 100% 官方；`maxSubagentSpawnsPerRun` 需调用方给出与宿主一致的配置；**agent 名验证只有拿到 discovery 才等价**，否则只能自建 agent 表 → 报告必须标 `agent-dimension: approximated`。
- 上游耦合：一次性接口契约，而非内部实现依赖，比深链稳固得多；但仍需上游发版，v0.1 时间窗内等不到。
- 副作用：import 子路径会连带载入 `node:fs`/`node:worker_threads`/`acceptance.ts`/`host-command.ts`（可接受，但文档应注明它不是"轻量纯函数包"）。

### 方案 C：两步模型校验（模型先 validate，再调模拟器）

形态：模型先 `subagent({ action: "validate", workflow: true | "./x.js" })`，把返回的 `{ok, errors, warnings}` 连同脚本一起交给 `run_workflow`；模拟器在报告中记录该结论并标注来源。

- **零越界、零复制、零上游改动**，用的就是官方工具本体，**完整性天然 100%**（含 args 归一化、cwd/agentScope 下的 agent 发现、`spawn-budget`）。
- 证据链真实存在：`subagent` 的返回作为 `toolResult` 持久化在会话记录（`toolName` + `content` 文本，`docs/session-format.md:92`），所以"模型确实调过官方 validate"**可事后审计**。
- 关键缺陷：**校验与运行之间存在脚本被改写的窗口**，且结论由模型转述。必须用 `scriptDigest` 把三者绑定（官方 validate 的输入、模拟器输入、报告 digest）；不一致就降级为 `UNVERIFIED`，禁止 PASS。
- 运维依赖：需要 `subagents_enable` 已激活；每次校验多一次模型往返与一次工具调用成本。

### 3.4 比较矩阵

| 维度 | A 独立 codemode 工具 | B 公开纯校验 API | C 两步模型校验 |
| --- | --- | --- | --- |
| 越过 model-only 边界 | 不越过（但 B 前只能深链，属另一条红线） | 不越过 | 不越过 |
| 需复制私有校验器 | B 落地前**必须**（禁止） | 否 | 否 |
| v0.1 时间窗内可用 | ❌ | ❌（需上游发版） | ✅ |
| 完整性：脚本静态规则 | 100%（转发官方） | 100% | 100%（工具本体） |
| 完整性：spawn budget | 需调用方注入同一配置 | 同 A | 官方自动注入 |
| 完整性：agent 名 | 需 public discovery（缺失） | 需 public discovery（缺失） | 100%（官方发现上下文） |
| 完整性：args 形状校验 | 需本仓重做 | 需本仓重做 | 官方自带 |
| 证据可复核性 | 强（同进程、可回传 digest） | 强 | 中（attestation；可升级为 transcript audit） |
| 上游耦合 | 中（函数签名 + 错误文案） | 低（一次性子路径契约） | 零（不 import 上游代码） |
| 失败模式 | 上游改文案 → 报告基线漂移 | 上游不发版 → 永久等待 | 模型跳过/伪造/先验后改 |
| 报告标记 | `verified` | `verified` | `attested`（+ digest 绑定） |

### 3.5 已考虑并否决的第四条路

**走 in-process RPC 的 `spawn`**（`docs/extension-api.md:122`）：文档称其 "goes through the same executor as the `subagent` tool, so agent discovery, validation, ... behave the same"，看起来像可编程校验入口。但它 ① **显式拒绝 management action**（`spawn` 不接受 `action: "validate"`），② 语义是**启动子代理**，会真的派发工作 —— 与"只读校验"背道而驰，也违反地图"不派发真实子代理"的约束。否决。

## 4. 裁决与建议

### 4.1 v0.1 采用方案 C，把"官方校验"降级为可审计 attestation

理由（按权重）：① 唯一在时间窗内可用且不触碰红线的方案；② 完整性最高（用官方工具本体，含 agent 发现与 args 校验）；③ 证据可锚定到 transcript，不是纯口头承诺。

落地契约（建议写入 #7 的插件边界）：

```ts
interface OfficialValidationEvidence {
  source: "subagent.validate";        // 只允许这一个值，禁止自建校验器冒名
  piSubagentsVersion: string;         // 来自 pi-subagents package.json
  scriptDigest: string;               // sha256(工作流脚本原文)
  ok: boolean;
  errors: { message: string; line?: number; column?: number; kind?: string }[];
  warnings?: { message: string; kind: string }[];
  context: { cwd: string; agentScope?: string };  // 决定 agent 发现结果
  verified: "attested";               // 模型转述；未做 transcript 复核
}
```

报告规则：

- `scriptDigest` 与本次模拟实际执行的脚本不一致 ⇒ 丢弃该证据并把 `officialValidation` 标为 `UNVERIFIED`，**即使模拟本身 PASS 也不得提级**。
- 缺失 `officialValidation` ⇒ 报告显式写 `officialValidation: absent`；模拟结论照常输出（模拟不依赖官方校验），但不得宣称"已通过官方校验"。
- `ok: false` 时模拟器**不自动拒绝**运行（官方静态规则与"能否模拟"不是同一问题），但报告必须并列官方错误；两份结论冲突时以 `CONFLICT` 标记暴露。

### 4.2 中期提案：向上游开 `./workflow-validation`（+ `./agent-discovery`）

- 形态：`src/api/workflow-validation.ts` 只做转发（`validateWorkflowScript` + `WorkflowScriptValidationResult` / `WorkflowScriptValidationOptions` / `WorkflowScriptValidationError` / `WorkflowScriptValidationWarning`），`package.json` 加 `"./workflow-validation": "./src/api/workflow-validation.ts"`；`docs/extension-api.md` 加一节说明"纯静态校验，非 dry-run"。
- 若要 agent 维度官方等价，需第二个提案：把 `discoverAgents` / `resolveAgentName` 收敛成 `./agent-discovery` 子路径。
- 提案成立后，方案 A 才作为**纯转发消费者**出现（`validate_workflow({ script | path })`），并保留 C 作为"上游未升级时的降级路径"。二者共存：A 有则用 A（`verified`），无则用 C（`attested`）。

### 4.3 明确不做的事

- 不通过修改 exposure / `defaultActive` / `setActiveTools` 让 `subagent` 变可调用（既绕边界，又会破坏 `terminate`、进度可见性与 supervisor 回复阻塞语义，见 §1.3）。
- 不通过深链 `pi-subagents/src/workflows/scripted-workflow.ts` 实现 A（本票禁止；私有契约一旦改动即静默失效）。
- 不复制 `validateWorkflowScript` 或其 AST 规则集"以求稳定"。

## 5. Non-Goals 与红线

1. **禁止**任何形式的 exposure 改写、宿主补丁、私有 API 反射来调用 `subagent`。
2. **禁止**内部深链 import 上游 `src/**`（含未被 exports 暴露的 `src/api/**` 路径）。
3. **禁止**复制/改写官方校验器冒充 `source: "subagent.validate"`；自建规则必须用不同 `source` 值并明确标注非官方。
4. 官方校验**不等于** dry-run：不做 IO、不解析动态 agent 名、不验证运行时 fan-out（`dynamic-spawn-count` 只是 warning）。报告不得表述为"运行前已验证行为"。
5. 官方 `ok: true` **不授权**真实执行，与地图既有决定一致。
6. 本报告不裁决"上游是否愿意接受 PR"——那是 #7 的沟通事项。

## 6. 证据索引（file:line）

宿主（`~/.pi/agent/install/releases/1.4.0/node_modules/@earendil-works/pi-coding-agent`）：

- `dist/core/extensions/types.d.ts:385-395` — `model-only` 语义与 `ToolExposure` 联合类型。
- `dist/core/agent-session.js:1160-1170` — `_getCallableTools()` 硬过滤。
- `dist/core/agent-session.js:387-401` — `_executeNestedToolCall` 使用 `_getCallableTools()`。
- `dist/core/nested-tool-calls.js:98-160` — 嵌套调用执行器。
- `dist/extensions/codemode/execute.js:448,468` — 沙箱只认 `ctx.tools`，调用走 `ctx.executeTool`。
- `docs/extensions.md:267-277` — 五种 exposure 的官方定义与激活语义。
- `docs/session-format.md:92` — `toolResult` 条目持久化 `toolName` + `content`。

pi-subagents（`参考/pi-subagents`，v0.82.0）：

- `src/shared/extension-context.ts:3-9` — `MODEL_ONLY_TOOL` 及三条语义理由。
- `src/extension/index.ts:746-748` — `subagent` 以 model-only 注册。
- `src/extension/tool-activation.ts:16-23` — `subagents_enable` 加载器与延迟声明。
- `src/workflows/scripted-workflow.ts:1937` — `validateWorkflowScript` 定义。
- `src/workflows/scripted-workflow.ts:1944-1955` — acorn 包装解析与错误行列修正。
- `src/workflows/scripted-workflow.ts:1789-1813` — `validateStaticChildAgents`（run/all/lanes）。
- `src/workflows/scripted-workflow.ts:1977-1985` — `runs` 重绑时关闭 agent 检查。
- `src/workflows/scripted-workflow.ts:2020-2043` — spawn-budget 错误 / dynamic 警告 / 去重。
- `src/workflows/scripted-workflow.ts:2057-2076` — `resolveWorkflowParserEntry()`（acorn + Bun 回退）。
- `src/runs/foreground/subagent-executor.ts:2629-2655` — `workflowValidationOptions()`（agent 发现注入）。
- `src/runs/foreground/subagent-executor.ts:2997-3012` — `buildWorkflowValidationResult`（JSON 文本 + `isError`）。
- `src/runs/foreground/subagent-executor.ts:5550-5578` — `action: "validate"` 分支（含 args 归一化）。
- `src/runs/foreground/subagent-executor.ts:5591-5597` — 真实启动前校验与阻断级 `kind` 过滤。
- `src/agents/agents.ts:3089` — `discoverAgents`（无公开出口）。
- `src/api/agents.ts:1-12` — 公开的只是注册能力。
- `src/api/workflow-resources.ts:1-6` — "纯能力子路径"的先例。
- `package.json` — `exports` 16 个条目（无 workflow 校验）、`private: true`、`acorn` 在 `dependencies`。
- `docs/tool-reference.md:3,15` — 激活前提与 `action: "validate"` 语义。
- `docs/workflows.md:100-107` — validate 的两种调用示例。
- `docs/extension-api.md:5-12,122` — 工作流资源子路径惯例；RPC `spawn` 的 validate/启动语义。

本仓探针：`/mnt/tmp/wfs-probe/probe.mjs`（隔离验证纯函数性，非集成路径）。
