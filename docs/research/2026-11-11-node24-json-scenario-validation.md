# Node 24 严格 JSON 解析、Schema 校验与错误定位方案（pi-workflow-simulator#41）

> 工单：pi-workflow-simulator#41（wayfinder / research）
> 上游地图：[场景目录与 JSON 草稿：规则热加载、严格校验与固化生命周期](https://example.com/pi-workflow-simulator#37)（#37）
> 下游消费票：#38（JSON 场景契约：信封字段、版本与 draft/catalog profile）
> 研究环境：Linux，`node v24.18.0`（`/usr/bin/node`），`npm 11.16.0`，仓库 `package.json:18` 声明 `"node": ">=24.0.0"`
> 研究边界：只读主仓源码/配置；受控 A/B 全部落在 `/mnt/tmp/lanes/pi-workflow-simulator-json-research/scratch/`，未安装任何依赖到主仓、未改 `package.json`/lockfile、未真实运行工作流。
> 标注约定：**【事实】**＝本机实测或一手文档/注册表可复核；**【建议】**＝基于事实的工程裁决，不是上游规范要求。

---

## 0. 结论摘要（TL;DR）

**【建议】采用「`jsonc-parser` 严格模式读 + `ajv` 2020-12 校验 + 自建纯语义层」三段式，不引入第二个 JSON 解析器、不用 `json-source-map`、不用 `json-dup-key-validator`。**

1. **解析层（含重复键与位置索引）**：`jsonc-parser@3.3.1`（MIT，0 依赖，微软/VS Code 维护）以 `parseTree()` 建立 AST，再用一次 AST walk 产出位置索引与重复键证据：
   - `parseTree` 给出语法错误 + **UTF-16 offset**（必须配 `disallowComments: true`、`allowTrailingComma: false`，且**任何 `errors[]` 非空即 fail-closed**，因为它是容错解析器，会带错返回 AST）；
   - AST walk 建立每个节点的 **JSON Pointer → UTF-16 code-unit offset** 索引（key/value 各一段区间，**不是 UTF-8 字节偏移**）；
   - **重复 key 检测**：object children 里同名属性可枚举，重复键能定位到**第二次出现的属性节点 offset**（实测 `/a` @ offset 19）。
2. **Schema 层**：`ajv@8.20.0` + `Ajv2020`（MIT，4 个直接依赖，官方 release 明确“add support for node 22/24”）。`strict: true`、`allErrors: true`、`verbose: false`、`validateSchema: true`；unknown fields 用 `additionalProperties: false` / 组合场景用 `unevaluatedProperties: false`。
3. **draft/catalog 双 profile**：**同一 dialect（2020-12）**、**共享 `$defs` 文件**、两个顶层 schema 各自 `allOf: [$ref 共享基座]` + `unevaluatedProperties: false`，catalog 追加必填来源/证据字段。**不要为 catalog 另选 draft-07**——实测 draft-07 的 `$ref` 兄弟关键字语义会让 `allOf + additionalProperties:false` 把合法字段判成多余字段。
4. **跨字段语义校验**：schema 只负责“形状/类型/枚举/唯一性/互斥”；**谓词注册表存在性、selector 唯一性、`expect.failedChecks ⊆ checks`、`sha256 ↔ 目标文件字节`、target 可读性**留在纯函数语义层，输出同构的结构化错误（pointer + line/column）。
5. **错误定位**：`ajv` 的 `instancePath` 是 RFC 6901 pointer（root 为 `""`），**不带行列号**；用解析层建的 pointer→offset 索引 join 出 1-based line/column。注意 `additionalProperties` 的 `instancePath` 指向**父对象**，必须拼 `params.additionalProperty` 才能落到出错键。
6. **标准 `JSON.parse` 的能力边界（实测）**：重复键静默 last-wins、大整数丢精度、错误位置**不是稳定契约**（13 个畸形样本里 2 个的 `SyntaxError` 完全不含 position/line/column）、BOM 直接拒绝且无位置、`readFileSync(..., "utf8")` 会把非法 UTF-8 静默替换成 U+FFFD 后照样 parse 成功。**不能**把 `JSON.parse` 当作严格解析器或定位器。

---

## 1. 现有契约基线（仓库事实，非推测）

| 事实 | 证据 |
| --- | --- |
| 场景现在是 **TS 模块默认导出**，`defineScenario()` 在模块加载期做形状校验；畸形场景是 exit 2，不启动模拟 | `src/preflight/scenario-module.ts:118`、`docs/USAGE.md:67` |
| 契约字段：`target{path,sha256}` / `args` / `results[]` / `controls?` / `checks` / `expect` | `src/contracts/scenario.ts:100-107` |
| `checks` 是 **TS 函数**（`InvariantCheck`），可读 `{result, calls}`，不能控制运行时 | `src/contracts/scenario.ts:84-90` |
| `results[]` 的元素是 `return`/`throw` 二选一，且 `when` 是 `{key, occurrence}` | `src/contracts/scenario.ts:43-59` |
| **只有 selector 会拒绝未知字段**（`key`/`occurrence` 之外一律 fail）；`target`、`results` 条目、`controls` 条目、顶层对象**都没有未知字段拒绝** | `src/preflight/scenario-module.ts:50-52`；`checkTarget` 32-36、`checkResults` 55-71、`defineScenario` 118-131 均无 `Object.keys` 白名单 |
| `context.cwd` 被 CLI 读取并校验为绝对路径，但 **`ScenarioDefinition` 契约里没有 `context` 字段**（注释承认是向前兼容） | `src/cli/load-scenario.ts:93-97`、`:100-115`；`docs/USAGE.md:40` 已在使用 |
| 场景路径必须绝对、扩展名 `.ts/.js/.mjs`、必须是已存在普通文件 | `src/cli/load-scenario.ts:31`、`:47-66` |
| 报告默认保留 `args`/`params.task` 等原文，脱敏需显式 `sanitize` | `docs/USAGE.md:184` |
| 当前唯一运行时依赖是 `acorn@8.18.0`；Node engines `>=24.0.0` | `package.json:18`、`:37-39` |

**给数据型 JSON 带来的三个契约缺口（【事实】）**：

1. `checks` 从“可执行函数”变成“谓词引用 + 类型化参数”后，`checks` 的存在性/参数合法性 **无法由 JSON Schema 单独证明**（依赖谓词注册表），必须落到语义层。
2. 现有 TS 校验对未知字段的宽容度是**分层的**（selector 严格、其余宽松）。JSON draft 若统一 `additionalProperties: false`，会**收紧**现有语义——这是有意的破坏性变更，应在 #38 明确写为契约变更，而不是静默“等价迁移”。
3. `context.cwd` 已在代码里生效但不在类型里；JSON 契约必须显式建模它（`context?: { cwd: string }`，绝对路径由语义层校验），否则会出现“schema 通过、preflight 才炸”的两段式错误。

**体量与风险**：`src/preflight/scenario-module.ts` 142 行、`src/contracts/scenario.ts` 114 行、`docs/USAGE.md` 219 行，均远低于 300 行警戒线；JSON 化会新增 schema 文件与一个解析/定位模块，建议新模块控制在 200 行内，不要把 schema 校验塞回 `scenario-module.ts`。

---

## 2. 标准 `JSON.parse` 实测：能做与不能做

实测脚本：`scratch/a-native.mjs`、`scratch/f-native-join.mjs`、`scratch/i-bytes.mjs`（Node v24.18.0，V8 13.6.233.17-node.50）。

### 2.1 能力矩阵

| 需求 | `JSON.parse` 行为（实测） | 结论 |
| --- | --- | --- |
| 重复 key | `{"a":1,"a":2}` → `{a:2}`；嵌套 `{"o":{"k":1},"o":{"k":2}}` → `{o:{k:2}}`；**零报错、零提示** | ❌ 不能检测 |
| unknown fields | 无 schema 概念，全部照收 | ❌ 不能 |
| 语法错误位置 | 13 个畸形样本中 **11 个** message 形如 `... at position 18 (line 3 column 7)`，**2 个完全没有位置**：`Unexpected token ',', "..." is not valid JSON`、BOM 的 `Unexpected token '﻿', ...` | ⚠️ 不是稳定契约 |
| 行列号基准 | 1-based；按 **UTF-16 code unit** 计列（`{"😀": 1, "b" 2}` 报 `position 14 (line 1 column 15)`，码点列应为 14） | ⚠️ 需注明口径 |
| 注释 / 尾逗号 | 均 `SyntaxError` | ✅ 严格（但无位置时不可定位） |
| BOM | `SyntaxError`，且该分支无 position/line/column | ❌ 定位差 |
| 大整数 | `{"id":12345678901234567890}` → `12345678901234567000` | ❌ 精度丢失 |
| `-0` | `Object.is(JSON.parse("-0"), -0) === true` | ✅ |
| `__proto__` | 解析为**自有属性**（`Object.hasOwn(o,"__proto__")===true`），`({}).polluted === undefined`，原型未被污染 | ✅ 安全 |
| `JSON.rawJSON` / `JSON.isRawJSON` | `typeof` 均为 `"function"` | ✅ 可用 |
| reviver 第三参 `context` | **存在**；仅 primitive 有 `context.source`（`[1e3, -0.50, "x"]` → `"1e3"`、`"-0.50"`、`"\"x\""`），对象/数组为 `{}` | ✅ 但只给“值原文”，**不给偏移** |
| 深度限制 | `"[".repeat(100000)+"]".repeat(100000)` 解析成功 | 无内建深度护栏 |
| 非法 UTF-8 字节（`ff fe`） | `readFileSync(p,"utf8")` 得到 U+FFFD 替换字符，`JSON.parse` **成功**；`new TextDecoder("utf-8",{fatal:true})` 抛 `TypeError` | ❌ 编码层不严格 |

### 2.2 reviver 的 `context.source` 是不是“定位方案”？

不是。**【事实】** ECMA-262 当前草案已把该能力纳入规范（`JSON.parse` 下的 `ParseJSON` / `JSON Parse Record` / `CreateJSONParseRecord`，见 <https://tc39.es/ecma262/multipage/structured-data.html#sec-json.parse>），MDN 明确其字段语义：*“For primitive values, the context argument has a field called `source` containing the source text of this value.”*（<https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/JSON/parse>）。本机 Node 24.18.0 实测一致。

但它只提供**值文本**，不提供该值在文档中的 offset；要靠它定位必须自己在原文里做子串搜索，遇到重复值/转义/重复键即歧义。**【建议】只把它用于“保留数字原文”这类值级需求（或干脆不用），定位一律走解析层的 offset 索引。**

### 2.3 严格读字节的正确起点

**【事实】** `readFileSync(path, "utf8")` 对非法 UTF-8 是**静默替换**，`JSON.parse` 随后照常成功（实测 `{"a":"\uFFFD\uFFFD"}`）。

**【建议】** 严格管线第一步不是 `JSON.parse`，而是：

```ts
const bytes = readFileSync(absPath);                      // 只读字节
const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); // 非法 UTF-8 → 抛错
if (text.charCodeAt(0) === 0xfeff) fail("BOM is not part of strict JSON"); // 显式拒绝，给出明确 code
```

理由：BOM 与编码错误都应该有自己的错误码，而不是变成“JSON 语法错误在 position 0”。

---

## 3. 候选组件事实（注册表一手数据 + 官方文档）

数据来自 `https://registry.npmjs.org/<pkg>`（2026-11-11 查询），许可证/发布时间/依赖均为 registry 字段原文。

| 包 | 最新版 | 发布时间 | 许可证 | 直接依赖 | unpacked | 类型 | 维护判断 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `ajv` | 8.20.0 | 2026-04-24 | MIT | 4（`fast-deep-equal`/`fast-uri`/`json-schema-traverse`/`require-from-string`） | 1.03 MB | 自带 `.d.ts` | 活跃；release notes 明示 “add support for node 22/24, drop node 16/21”（<https://github.com/ajv-validator/ajv/releases>） |
| `ajv-formats` | 3.0.1 | 2024-03-30 | MIT | 1（`ajv ^8`） | 57 KB | 自带 | 稳定；仅在需要 `format` 断言时加 |
| `jsonc-parser` | 3.3.1 | 2024-06-24 | MIT | **0** | 213 KB | 自带 | 微软 `microsoft/node-jsonc-parser`；registry `modified` 2026-07-16，但**无 3.3.1 之后发版**，属“低变更、随 VS Code 走” |
| `json-source-map` | 0.6.1 | **2019-08-07** | MIT | 0 | 40 KB | **无** | 停更 7 年；实测语法错误无 `line/column` 字段（见 §4.3） |
| `json-dup-key-validator` | 1.0.3 | **2021-02-06** | MIT | 1（`backslash`） | 21 KB | 无 | 单一用途、停更；**以字符串 message 抛错**，无结构化 offset |
| `@hyperjump/json-schema` | 1.18.0 | 2026-10-05 | MIT | 6 | 453 KB | 自带 | 活跃；完整 dialect（04/06/07/2019-09/2020-12）+ 官方 Output Format 四级；ESM、**异步 API** |
| `@cfworker/json-schema` | 4.1.6 | 2026-11-04 | MIT | **0** | 395 KB | 自带 | 活跃；同步、draft 4/7/2019-09/2020-12 |
| `jju` | 1.4.0 | **2018-07-30** | MIT | 0 | 70 KB | 无 | 停更；实测 `duplicate_keys:"error"` **未生效**（仍返回 `{a:2}`），`README` 无此选项 → 排除 |
| `lossless-json` | 4.3.3 | 2026-10-21 | MIT | 0 | 365 KB | 自带 | 活跃；仅在必须保大整数原文时考虑 |
| `comment-json` | 5.0.0 | 2026-04-12 | MIT | 2（含 `esprima`） | 73 KB | 自带 | 面向 JSONC 读写，不解决重复键/定位，**不选** |

补充事实：
- `jsonc-parser` 官方 README 只承诺 `parse` / `parseTree` / `visit` / `printParseErrorCode`，**没有重复键 API**；实测 `parse('{"a":1,"a":2}')` 返回 `{a:2}` 且 `errors=[]`，所以重复键必须靠遍历 `parseTree`（`scratch/c-libs.mjs`）。
- `jsonc-parser` 默认是 **JSONC**（注释容忍）：`parse('{ /*x*/ "a": 1 }')` 成功；加 `disallowComments:true` 后报 `error:10, offset:2`。**严格 JSON 必须显式关掉这两项**，否则它比 `JSON.parse` 更宽松。
- `ajv` 支持 draft-07 / 2019-09 / 2020-12 三套入口：`ajv`（默认 draft-07）、`ajv/dist/2019.js`、`ajv/dist/2020.js`；实测三套均可编译并返回 `instancePath`（`scratch/d-draft07.mjs`、`h-cfworker.mjs`）。

---

## 4. A/B 实测：候选组合的真实行为

所有脚本在 `scratch/`，可直接 `node <file>` 复跑；文档样本 393 B（小型 draft）与 80,623 B（400 条 results 的放大件）。

### 4.1 重复键检测

| 方案 | 结果 | 证据 |
| --- | --- | --- |
| `JSON.parse` | `{"a":1,"a":2}` → `{a:2}`，静默 | `a-native.mjs` |
| `jsonc.parse` | 同上，`errors=[]` | `g-edges.mjs` |
| `jsonc.parseTree` 手写 walk | 命中 `[{path:"/a", name:"a", offset:19}]`（`{"a":1,"b":{"a":2},"a":3}`），嵌套同名按父路径区分 | `c-libs.mjs` |
| `json-dup-key-validator` | `throw Error("Syntax error: duplicated keys \"a\" near :2},\"a\":3}")`；**只有字符串，无 offset/pointer** | `c-libs.mjs` |
| `jju` (`duplicate_keys:"error"`) | 未生效，返回 `{a:2}` | 父会话复跑 `verify-extra.mjs` |

**【事实】** RFC 8259 §4 只说“names SHOULD be unique”，并明确重复名时行为不可预测（"Many implementations report the last name/value pair only"，<https://www.rfc-editor.org/rfc/rfc8259>）。所以“拒绝重复键”是**我们的策略选择**，不是 JSON 规范强制。

**【建议】** 用 `parseTree` walk 自建检测：一次树遍历同时得到重复键 offset 和全量 pointer 索引，成本低于再引入 `json-dup-key-validator`（后者还要再解析一遍全文档，见 §4.5）。

### 4.2 unknown fields

| 场景 | 实测 |
| --- | --- |
| `additionalProperties:false`，顶层多 `extra` | `valid=false`，error `instancePath:""`、`keyword:"additionalProperties"`、`params.additionalProperty:"extra"` |
| 嵌套对象多 `meta.typo` | `instancePath:"/meta"`、`params.additionalProperty:"typo"` → **必须拼 pointer 才能定位到键** |
| `__proto__` 作为数据键 | ajv 判为 additionalProperty 并拒绝（`{"__proto__":{...}}` 在 `JSON.parse` 后是自有属性，不污染原型） |
| **draft-07**：`allOf:[{$ref:"#/definitions/base"}] + additionalProperties:false` 校验 `{a:"x"}` | **`valid=false`，把合法字段 `a` 判成多余**（`params.additionalProperty:"a"`）——draft-07 的 `$ref` 兄弟关键字被忽略，`additionalProperties` 看不到 `allOf` 内已声明的属性 |
| **2020-12**：`allOf:[{$ref:"#/$defs/base"}] + unevaluatedProperties:false` 校验 `{a:"x"}` | `valid=true`；`{a:"x",c:1}` → `params.unevaluatedProperty:"c"` |

**【事实】** `unevaluatedProperties` 是 2020-12 的核心词汇（core §11.3，<https://json-schema.org/draft/2020-12/json-schema-core#section-11.3>），正是为解决 `$ref`/`allOf` 组合下“已评估属性”跨子模式不可见的问题。

**【建议】** draft 与 catalog **都锁 2020-12**，统一用 `unevaluatedProperties:false` 做“组合后的未知字段拒绝”，而不是在子模式里散落 `additionalProperties:false`。

### 4.3 错误定位：ajv pointer ↔ 解析层 offset 的 join

实测（`f-native-join.mjs`，文档 9 行）：

```json
{"instancePath":"/meta","keyword":"additionalProperties","additionalProperty":"typo","targetPtr":"/meta/typo","loc":{"keyLine":4,"keyColumn":5}}
{"instancePath":"/results/0","keyword":"additionalProperties","additionalProperty":"extra","targetPtr":"/results/0/extra","loc":{"keyLine":9,"keyColumn":7}}
```

- `json-source-map` 的 pointer 表精度够（`/extra` → key `{line:16,column:2,pos:284}`），但**语法错误时 `e.line/e.column/e.pos` 全为 `undefined`**，且包停更于 2019、无类型声明 → 只能当“值定位器”，不能当错误定位器。
- `jsonc-parser` 的 `ParseError[]` 直接给 `offset`/`length`，`printParseErrorCode` 给人读码；转行列只需一次线性扫描或预建行首索引。注意 CRLF：offset 把 `\r\n` 计 2 个 code unit（实测错误 offset 20），按 `\n` 分行不影响行号，但同列号口径要在错误信息里写清。
- **BOM 特例**：`jsonc.parse` 对 BOM 报 `error:1 (InvalidSymbol), offset:0`，**却仍返回解析值**；若只看返回值会漏掉。再次说明必须 `errors.length > 0 ⇒ fail`。

**【建议】** 错误模型统一为：

```ts
interface StrictJsonIssue {
  readonly code: "json.syntax" | "json.duplicate-key" | "json.unknown-field"
             | "schema.type" | "schema.enum" | "schema.required" | "semantic.*";
  readonly message: string;
  readonly pointer: string;          // RFC 6901，root = ""
  readonly offset?: number;          // UTF-16 code units
  readonly line?: number;            // 1-based
  readonly column?: number;          // 1-based, UTF-16 units
  readonly keyword?: string;         // ajv keyword
  readonly schemaPath?: string;      // ajv schemaPath
}
```

### 4.4 互斥字段（return/throw）放在 schema 里的代价

`oneOf: [{required:["return"], not:{required:["throw"]}}, ...]` 实测可正确判定，但错误噪声大：

- 缺两者 → 3 条 error（两个 `required` + 一个 `oneOf must match exactly one schema`）；
- 两者都给 → 3 条 error（两个 `not` + `oneOf`）；
- 且 `strict:true` 下 `strictRequired` 要求每个出现 `required` 的子模式**必须同层声明 `properties`**，否则编译期直接抛：
  `strict mode: required property "throw" is not defined at "#/.../oneOf/0/not" (strictRequired)`。

**【建议】** 互斥性仍可由 schema 兜底（`oneOf` 或 `not+anyOf`），但**面向作者的主错误由语义层发**（“result[3] must have exactly one of return/throw”），避免把 ajv 的组合噪声直接甩给用户。

### 4.5 性能（单进程、短时重复测量；非严格冷启动或统计基准，仅作数量级参考）

以下数据全部来自父会话修正后的 `verify-f-native-join.mjs.log` 与 `verify-bench.log`，替换原报告中未能完整执行的探针数据。

| 操作 | 393 B 文档 | 80,623 B 文档 |
| --- | --- | --- |
| `JSON.parse` | 0.0013 ms | 0.165 ms |
| `jsonc.parse`（不要 tree） | — | 0.919 ms |
| `jsonc.parseTree` | 0.0114 ms | 1.123 ms |
| `json-source-map.parse` | 0.0108 ms | 2.219 ms |
| `json-dup-key-validator.parse` | — | 1.841 ms |
| `ajv` compile（含新实例） | — | 8.087 ms |
| `ajv` validate（已编译，400 条） | — | **0.028 ms** |
| `hyperjump` compiled validate | — | 0.537 ms |
| `cfworker` validate（构造后） | — | 1.290 ms |

**【事实】** 小文档只对 `JSON.parse` / `jsonc.parseTree` / `json-source-map` 做了复跑，均约为 0.01 ms 量级；未测候选不能据此外推。80 KB 放大件只用于比较本次环境中的相对数量级，不能据此直接制定生产性能阈值。对目标 draft 体量而言，依赖数、错误质量与维护风险比微秒级解析差异更重要。

**【建议】** 需要优化的是 `ajv` 的本次约 **8.1 ms 编译**：CLI 每次进程启动都要付一次；长驻扩展进程应按 `schemaSha256` 缓存编译结果（`ajv` 的 `compile()` 返回可直接复用的 validate 函数）。

### 4.6 备选校验器的真实取舍

| 维度 | `ajv` 8.20 | `@hyperjump/json-schema` 1.18 | `@cfworker/json-schema` 4.1.6 |
| --- | --- | --- | --- |
| 同步/异步 | 同步 | Schema 注册/编译为 async；`await validate(uri)` 得到的 compiled validator 同步调用 | 同步 |
| 输出 | `instancePath` + `keyword` + `params`（紧凑） | 官方 Output Format：`BASIC/DETAILED/VERBOSE`，含 `absoluteKeywordLocation` 与嵌套链 | 扁平链（含父级 `properties` 噪声），`instanceLocation` 带 `#` 前缀 |
| 交叉 dialect `$ref` | 不支持跨 dialect 实例混用 | **支持** | 未验证 |
| 本次 80 KB 短时探针 | 0.028 ms | 0.537 ms | 1.290 ms |
| 依赖 | 4 | 6 | **0** |
| 适用位置 | **运行时校验** | **测试期一致性 oracle**（对拍 ajv 的判定） | 需要零依赖嵌入时的备选 |

`@hyperjump` 官方文档提供 DETAILED 等结构化输出；父会话修正探针复核了 BASIC 有效性与 compiled validate 性能，但未把原脚本中的 DETAILED 示例当成有效证据。是否利用详细输出可留待测试期对拍时再验。

---

## 5. 推荐方案

### 5.1 管线（每次运行重新读同一份 JSON 字节）

```text
bytes = readFileSync(scenarioPath)                 // 不改文件、不缓存旧内容
scenarioSha = sha256Hex(bytes)                     // 先绑定本次规则身份
text  = TextDecoder("utf-8", {fatal:true})          // 非法编码 → strict.json-encoding
if (BOM) fail("json.bom")                           // 显式拒绝，不交给语法错误
ast   = jsonc.parseTree(text, errors, {
          disallowComments: true,
          allowTrailingComma: false,
          allowEmptyContent: false,
        })
if (errors.length > 0) fail(firstError, offset→line/col)   // 容错解析器：有错即失败
index = walk(ast)  // 一次遍历同时产出：
                   //   pointers: Map<pointer, {keyOffset, valueOffset}>
                   //   duplicates: [{pointer, key, offset}]
if (duplicates.length > 0) fail("json.duplicate-key", ...)
data  = JSON.parse(text)          // 或复用 tree 的 value，二者等价；重复键已在此前拦截
schema = loadProfile(profile)     // draft | catalog，见 5.2
validate = compiledCache.get(schemaSha256) ?? ajv.compile(schema)
if (!validate(data)) failAll(validate.errors.map(toIssue).map(joinLineColumn))
semantic = checkSemantics(data, profile)   // 5.3；target.sha256 与目标文件字节在此比对
```

**为什么不是“先 `JSON.parse` 再补”**：`JSON.parse` 成功之后，重复键信息已经不可逆丢失（只剩最后一个值），无法事后检测。顺序必须是“先解析树/查重，再取值”。

### 5.2 draft / catalog 双 profile（共享 2020-12）

```text
schemas/
  scenario.base.schema.json        # $id: .../scenario.base.schema.json, $defs: selector/target/result/control
  scenario.draft.schema.json       # $ref base + unevaluatedProperties:false
  scenario.catalog.schema.json     # $ref base + 追加来源/证据必填 + unevaluatedProperties:false
```

```jsonc
// scenario.draft.schema.json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://pi-workflow-simulator.invalid/schemas/scenario.draft.schema.json",
  "$ref": "scenario.base.schema.json#/$defs/envelope",
  "unevaluatedProperties": false
}
```

要点（【建议】）：
- **一个 dialect**：两个 profile 都用 2020-12，只用一个 `Ajv2020` 实例；`$schema` 只出现在 **schema 文件**里，数据里用 `schemaVersion`（整数），两者不要混名。
- **共享 `$defs`**：base 里定义 `selector`、`target`、`resultEntry`、`controlStep`、`predicateRef`；profile 只做“增减必填 + 收紧枚举”。
- **catalog 追加**：`source`（仓库/路径/commit 或工单引用）、`review`（审核事实引用，**不是** `reviewed:true` 自证字段）、`teeth`（防退化守卫标识）。draft 可缺席，catalog 必填。
- **不要用 draft-07**：`$ref` 兄弟关键字语义 + `additionalProperties` 组合会产生假阳性（§4.2 实测），且 ajv 8.20 默认实例只注册 `http://json-schema.org/draft-07/schema#`，**不认 `https://` 变体**（实测报 `no schema with key or ref`）。

### 5.3 Schema 与语义层的分界

| 归 schema | 归语义层（纯函数，无 IO 以外副作用） |
| --- | --- |
| 类型、必填、枚举、`pattern`（sha256 64 hex）、`minimum`、数组/对象形状 | 谓词 ID 是否存在于**版本化谓词注册表**、参数是否匹配该谓词的类型化 schema |
| 未知字段拒绝（`unevaluatedProperties:false`） | `{key, occurrence}` 组合在 `results`/`controls` 内唯一 |
| `return`/`throw` 互斥（兜底） | `expect.failedChecks ⊆ Object.keys(checks)`；空 `checks` 与 `expect.verdict` 的一致性 |
| `schemaVersion` 的 `const` | `target.path` 可读、`sha256` 与磁盘字节一致、`context.cwd` 绝对且存在 |
| `results[].when.occurrence` 正整数 | 静态预检只能分析静态所需 agent/spawn 等事实；实际 launch 是否命中结果表、条目是否未消费由**运行期结果表**判定，不得伪装成 JSON 静态语义可证 |

理由：schema 的报错天然是“位置 + 关键字”，语义层的报错是“业务含义”；把两者混进 `oneOf`/`if-then` 会把作者引向 ajv 的组合噪声（§4.4），也让 catalog 的 strictness 变得不可读。

### 5.4 ajv 配置（实测过的坑都写进来）

```ts
const ajv = new Ajv2020({
  strict: true,          // 未知 schema 关键字 → 编译期报错
  allErrors: true,       // 一次给全，不逼作者反复试错
  verbose: false,        // 实测 verbose:true 会把整段 data 塞进 error.data（可能含 task 原文）
  validateSchema: true,  // 先验 schema 自身合法
  allowUnionTypes: false,
});
```

- `strict:true` 的三个实测约束：`unevaluatedProperties` 所在层必须有 `type:"object"`（`strictTypes`）；每个用 `required` 的子模式必须同层声明 `properties`（`strictRequired`）；schema 关键字拼写错误直接编译失败（`propertie` → 报错）。这是**优点**（schema 也是被校验的输入），但要求 schema 作者写“显式”而不是“极简”。
- `verbose:true` 会附 `data`（实测 `{"data":"secret-task-name"}`）。报告默认保留原文已经是既有特性（`docs/USAGE.md:184`），**不要**再让校验错误额外复制敏感值。
- 编译结果按 `schemaSha256` 缓存；schema 内容变了必须重新编译，不能只按 `profile` 名缓存。

### 5.5 错误呈现

```json
{
  "code": "json.duplicate-key",
  "message": "duplicate key \"a\" (first seen at /a)",
  "pointer": "/a",
  "offset": 19,
  "line": 1,
  "column": 20
}
```

```json
{
  "code": "schema.unknown-field",
  "message": "unknown field \"typo\" in meta",
  "pointer": "/meta/typo",
  "keyword": "additionalProperties",
  "schemaPath": "#/properties/meta/additionalProperties",
  "line": 4,
  "column": 5
}
```

`additionalProperties` 的 pointer 修正规则（必须写进实现，且有单测）：`keyword === "additionalProperties"` 时 `pointer = instancePath + "/" + escapePointer(params.additionalProperty)`，`unevaluatedProperties` 同理用 `params.unevaluatedProperty`；其余关键字用 `instancePath`。转义按 RFC 6901（`~`→`~0`，`/`→`~1`）。

---

## 6. 明确不选的路（及原因）

| 方案 | 否决理由（实测/事实） |
| --- | --- |
| `JSON.parse` + reviver 自建定位 | reviver 只给 primitive 的 `source` 文本，不给 offset；重复值/转义导致子串搜索歧义；错误位置本身不稳定（2/13 样本无位置） |
| `json-source-map` 作为主定位器 | 2019 年后停更、无类型；语法错误时 `line/column/pos` 全 `undefined` |
| `json-dup-key-validator` 专包 | 2021 年后停更；只能抛字符串，无结构化位置；需整篇再解析一次（80 KB 复跑 1.841 ms，比 `parseTree` 的 1.123 ms 慢） |
| `jju` | 2018 年后停更；`duplicate_keys:"error"` 实测未生效 |
| 自写 JSON 扫描器 | 需要正确实现转义、代理对、数字文法、UTF-16 偏移、错误恢复，维护成本远高于引一个 0 依赖、微软维护的 parser |
| 只用 `@hyperjump` 做运行时 | Schema 注册/编译为 async，且本次 compiled validate 探针慢于 Ajv、6 个依赖。它更适合**测试期对拍** |
| 只用 `@cfworker` | 同步、0 依赖是优点，但错误链含父级噪声、本次探针慢于 Ajv；可作为“依赖受限”场景的备选，不作首选 |
| 为 catalog 单独用 draft-07 | 组合语义假阳性（§4.2）+ ajv 只认 `http://` 的 draft-07 `$schema`，双实例双 dialect 徒增复杂度 |

---

## 7. 未决问题（不阻塞本报告，交 #38/#39/#40 裁决）

1. **`checks` 谓词引用的形状**：`{predicate: "delivered", args: {...}}` 还是 `{"$predicate": ...}`？取决于 #39 的谓词注册表；schema 只能约束“字符串 ID + 对象参数”，注册表存在性必须语义层做。
2. **draft profile 是否允许缺 `context.cwd`**：现有 CLI 要求 `--cwd` 或 `context.cwd` 二者其一；JSON draft 是否把 `context` 设为必填，需要产品裁决（影响“草稿可移植性”）。
3. **`schemaVersion` 与 `$schema` 的双版本策略**：数据用 `schemaVersion: 1`，schema 文件用 `$schema` dialect URI + 自身 `$id` 版本；是否再引入 `contractVersion` 与报告里的 `SCENARIO_CONTRACT_VERSION` 对齐，需要在 #38 明确。
4. **catalog 的“来源/牙齿证据”必填字段清单**：依赖 #38（契约）与 #40（生命周期），本报告只给结构性建议，不替它们定字段名。
5. **错误消息语言**：现有 preflight 错误是英文（`scenario.target.sha256 must be ...`）；JSON 校验错误建议沿用英文 + 稳定 `code`，中文只做文档解释，不把自然语言当契约。
6. **大整数**：若未来 args/results 需要精确 64 位整数，需引入 `lossless-json` 或约定“大整数一律字符串”；当前场景语料无此需求，**暂不引入**。
7. **性能门禁**：建议给“单场景解析+校验”设一个上限（例如 < 50 ms，含 ajv 编译冷启动），但当前没有基线数据支撑具体数值，需施工期实测后再定。

---

## 8. 事实 / 建议分界

- **【事实】**：Node 24.18.0 的 `JSON.parse` 行为（重复键、错误消息两种形态、`context.source`、大整数、`__proto__`、BOM/UTF-8）；`jsonc-parser`/`ajv`/`hyperjump`/`cfworker`/`json-source-map`/`json-dup-key-validator` 的实测输出与耗时；registry 的版本/许可/依赖/发布时间；ECMA-262/MDN/RFC 8259/JSON Schema core 的原文；仓库现有契约与 `context.cwd` 的实现-类型不一致。
- **【建议】**：三段式管线、2020-12 单 dialect、双 profile 共享 `$defs`、schema/语义层分界、错误模型字段、ajv 配置与缓存策略、否决清单。
- **未验证/未知**：`jsonc-parser` 上游后续版本计划（GitHub 在本环境超时，只有 registry 元数据）；`@hyperjump` 与本项目 schema 的交叉 dialect 兼容性（未做对拍）；真实事故语料迁移后的 schema 覆盖率（需施工期统计）。

---

## 9. 证据索引

**本机实测脚本**（均在 `scratch/`，可复跑）
- `a-native.mjs`：`JSON.parse` 重复键/错误消息/大整数/`__proto__`/reviver
- `b-reviver-ctx.mjs`：reviver 第三参 `context.source` 逐值采样
- `c-libs.mjs`：ajv 2020/draft-07、jsonc、json-source-map、json-dup-key-validator、lossless-json 的前段有效证据；Hyperjump 导入错误部分不作为证据
- `d-draft07.mjs`：draft-07 `$schema` URI 四种写法
- `e-bench.mjs`：原探针，Hyperjump 导入/注册有误，**不作为最终性能证据**
- `verify-extra.mjs`：父会话复核 UTF-16 offset vs UTF-8 字节、jju 重复键、Hyperjump 正确导入/注册与有效性
- `verify-bench.mjs`：父会话复核的 80 KB 统一基准；三者均先验证 `valid=true` 再测速
- `f-native-join.mjs`：13 个畸形样本、393 B 性能与 pointer→行列 join 的前段有效证据；后续 strictTypes 中止部分不作为证据，组合语义由 h/修正探针复核
- `g-edges.mjs`：`__proto__`、UTF-16 列口径、JSONC 默认宽松、CRLF
- `h-cfworker.mjs`：cfworker 错误链与性能、draft-07 组合假阳性
- `i-bytes.mjs`：非法 UTF-8、BOM、`verbose` 泄漏 `data`；jju 由 `verify-extra.mjs` 复核

**一手外部来源**
- ECMA-262 `JSON.parse`（含 JSON Parse Record）：<https://tc39.es/ecma262/multipage/structured-data.html#sec-json.parse>
- MDN `JSON.parse`（`context.source` 契约）：<https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/JSON/parse>
- RFC 8259 §4（重复名行为不可预测）：<https://www.rfc-editor.org/rfc/rfc8259>
- JSON Schema 2020-12 Core §11.3 `unevaluatedProperties`：<https://json-schema.org/draft/2020-12/json-schema-core#section-11.3>
- JSON Schema 2020-12 元 schema：<https://json-schema.org/draft/2020-12/schema>
- JSON Schema draft-07 发布说明：<https://json-schema.org/draft-07/json-schema-release-notes>
- Ajv strict mode：<https://ajv.js.org/strict-mode.html>
- Ajv options（`allErrors`/`verbose`/`strictRequired`）：<https://ajv.js.org/options.html>
- Ajv releases（8.20.0 支持 Node 22/24）：<https://github.com/ajv-validator/ajv/releases>
- `jsonc-parser`：<https://www.npmjs.com/package/jsonc-parser>（源码 `microsoft/node-jsonc-parser`，本机 `node_modules/jsonc-parser/README.md:92-100,159-165`）
- `@hyperjump/json-schema`：<https://www.npmjs.com/package/@hyperjump/json-schema>（本机 `README.md`：dialect 列表、`*` 导入模式、Stable/Experimental 分离）
- `@cfworker/json-schema`：<https://www.npmjs.com/package/@cfworker/json-schema>
- registry 元数据：`https://registry.npmjs.org/{ajv,jsonc-parser,json-source-map,json-dup-key-validator,@hyperjump/json-schema,@cfworker/json-schema,jju,lossless-json}`（2026-11-11 查询）

**仓库锚点**
- `package.json:18` engines；`:37-39` 依赖
- `src/contracts/scenario.ts:43-59` results；`:84-90` checks；`:100-107` `ScenarioDefinition`
- `src/preflight/scenario-module.ts:32-36` target；`:43-52` selector（唯一未知字段拒绝）；`:55-71` results；`:118-131` `defineScenario`（无顶层未知字段拒绝）
- `src/cli/load-scenario.ts:31` 扩展名；`:47-66` 路径门禁；`:93-115` `context.cwd` 读取（契约外字段）
- `docs/USAGE.md:40` `context.cwd` 示例；`:67` 形状校验 exit 2；`:83` cwd 优先级；`:184` 报告保留原文

---

## 10. 父会话复核记录

为避免把子代理的“完成”误当作证据，父会话直接审阅探针并重跑关键实验，作出以下修正：

1. 原 `c-libs.mjs` / `e-bench.mjs` 将 Hyperjump 官方导出 `@hyperjump/json-schema/draft-2020-12` 错写为 `draft/2020-12`，且注册参数不完整；原 `out.log` / `bench.log` 实际以异常结束。最终 Hyperjump 结论只采用修正后的 `verify-extra.mjs` / `verify-bench.mjs`。
2. 原 `f-native-join.mjs` 在小文档与 pointer join 输出后，因 `unevaluatedProperties` 所在层缺 `type:"object"` 而触发 strictTypes 并提前中止；组合语义由 `h-cfworker.mjs` 和修正探针复核，未把原脚本未执行部分当成实测。
3. `verify-extra.mjs` 实测重复属性在 emoji 前缀下 `utf16Offset=14`、`utf8ByteOffset=16`，证明 offset 不能称为字节偏移；同时补齐了原报告缺失文件的 jju 探针，`duplicate_keys:"error"` 在两种 options 下仍返回 `{a:2}`。
4. 性能表已整体替换为修正后统一基准。原始比例与“冷启动、无 warmup”表述不再作为结论；短跑数据只用于数量级比较。
5. 报告同时将“实际 launch 覆盖由静态扫描证明”修正为“运行期结果表职责”，并把 scenarioSha256 调整到读取字节后立即计算，保持单次运行的身份与字节同源。
