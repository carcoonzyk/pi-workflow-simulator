# pi-workflow-simulator

工作流风险模拟器使用同一份原样工作流脚本重放可信事故场景，以事件证据判断场景内的行为不变量。

## Language

**Scenario**:
一次具有确定目标脚本、原始 args、外部结果控制和场景断言的模拟运行；一个事故可以对应多个 Scenario。
_Avoid_: 模板、拓扑、lane 配置

**Target Script**:
未经模拟器改写的工作流 JavaScript 原文；其路径与内容摘要共同标识被模拟的对象。
_Avoid_: 改写脚本、内嵌变异逻辑

**Result Table**:
Scenario 中按实际 Fake Launch 的 key 与出现序号精确指定外部子运行结果的数据表，不规定这些结果的完成顺序；内核复用不消耗新的结果。
_Avoid_: 调用序列快照、task 匹配规则、源码调用次数

**Control Step**:
Scenario 中根据已观察事件，使一个受控 Fake Launch 完成、触发超时或停止的步骤；它不是工作流的屏障或拓扑节点。
_Avoid_: Barrier、Merge、Gate、真实墙钟等待

**Pending Call**:
已经启动、但 Scenario 尚未安排完成的外部调用。
_Avoid_: 已完成、自动跳过

**Simulation Verdict**:
对一次 Scenario 的判定：PASS、VIOLATION、SIMULATION_ERROR 或 UNSUPPORTED；它不是对真实执行的授权。
_Avoid_: 测试通过率、生产验收、Review 结论

**Reproduction Expectation**:
对某一目标版本所预期的 Simulation Verdict；它独立于实际判定，用于区分缺陷版复现与修复版转绿。
_Avoid_: 只看任意失败、将 VIOLATION 当成模拟器故障

**UNSUPPORTED**:
目标脚本或场景要求了尚未建模的运行时能力，因而不能形成场景内行为判定的结果。
_Avoid_: 空结果、跳过、默认成功

**Simulation Report**:
一次 Scenario 的可复核记录，包括输入身份、兼容基线、调用证据、逐项断言和判定；默认完整保留行为证据，不自动公开或投稿。
_Avoid_: 子代理验收报告、真实运行回执、自动脱敏摘要

**Compatibility Source**:
模拟器所承接的工作流校验与运行能力的固定上游版本、提交和许可证来源；它不是上游对模拟器的持续背书。
_Avoid_: 官方持续认证、上游实时同步、本地 local 分支

**Fake Launch**:
模拟器向工作流运行内核提供的子运行能力：按 Scenario 的结果表和完成步骤返回结果，不启动真实子代理。
_Avoid_: 真实派发、模拟子代理施工、真实 host 命令

**Execution Outcome**:
目标脚本在执行边界上的 completed、rejected、unsupported 或 simulation-error 结果；它与场景不变量的 Simulation Verdict 分开。
_Avoid_: 只看 ok 字段、把目标 rejection 当模拟器故障

**Fault**:
Scenario 对外部子运行失败或中止的具名事件及其真实返回/抛出形状；故障标签不替目标脚本进行错误分类。
_Avoid_: 全局错误分类器、由 fault.kind 决定重试

**Trace**:
一次 Scenario 内按单调事件序号记录的原始调用、实际 Fake Launch、控制、完成、故障和输出事实；pending 是明确状态，不是推定的成功或失败。
_Avoid_: 全轨迹金标、墙钟等价、仅文本摘要

**Invariant Check**:
Scenario 内一个具名的行为断言；普通不成立是 failed，断言自身异常是 error，二者不得混同。
_Avoid_: 全局默认规则、拓扑模板、仅检查 ok 字段

**Shared Predicate**:
供 Invariant Check 显式调用的纯查询或比较函数；它不决定写者身份、拓扑约束或场景判定。
_Avoid_: 全局规则注册表、按 agent 名推断只读、自动执行所有检查

**Evidence Declaration**:
Scenario 输入中提供的文本或结构化声明，例如 ticket_delivered:false；它可验证工作流如何处理声明，但不证明相应 Git、文件或工单事实真实存在。
_Avoid_: 真实外部证据、实际提交证明、真实工单核验

**Incident Submission**:
真实编排事故在对应项目工单中的原始记录；是否转化为 Scenario 由模拟器项目另行评估，二者不自动同步状态。
_Avoid_: 自动投稿、自动修复、由失败工具调用直接生成场景

### JSON Scenario Contract

**Contract Version**:
Scenario 输入语义的显式主版本；历史 TS 模块为 1，纯数据 JSON 为 2，硬切换后生产仅接受 2，与 Report Schema 版本和 JSON Schema dialect 相互独立。
_Avoid_: schemaVersion 混称、把报告版本或 dialect 当成场景契约版本

**Draft Scenario**:
以纯数据 JSON 表达、位于 drafts 的 Scenario 输入；每次运行以当前字节为身份，尚未经过 Curated Catalog 提升。
_Avoid_: 临时 TypeScript 规则、可执行草稿、会话补丁

**Curated Catalog**:
经来源、Teeth Control 和独立审核后固化的 Scenario 集合；与 drafts 隔离，不自动从 Draft Scenario 晋升。
_Avoid_: 全局规则库、固定工作流模板、自动收录目录

**Promotion Candidate**:
等待独立审核的 catalog-profile Scenario，位于 candidates 并在审核期间冻结字节；未通过审核不得进入 Catalog Index 或发布。
_Avoid_: 已固化场景、第三套 Schema、审核中可继续编辑的草稿

**Draft Revision**:
Draft Scenario 被覆盖前按旧内容摘要保存的只读快照；以内容寻址且永不覆盖，可由后续运行显式选择。
_Avoid_: 以时间戳判版、覆盖旧草稿、模拟器自动归档

**Validation Profile**:
按 Scenario 所在目录应用的契约严格度；draft 与 catalog 共享基础语义，catalog 额外要求来源、Teeth Control 和 Review Reference。
_Avoid_: 可跳过的 lint、由 JSON 自报的 profile 字段

**Validation Outcome**:
静态读取与校验 Scenario Snapshot 后得到的 valid/invalid、issues 和可选 Scenario Identity；它不是 Simulation Verdict，也不产生模拟报告。
_Avoid_: 校验通过即 PASS、validate 生成模拟 artifacts

**Catalog Index**:
构建期从 Curated Catalog 生成的 Scenario Reference 到包内相对路径与内容摘要的只读索引；它只用于发现，运行时仍须以实际 Scenario Snapshot 复核身份。
_Avoid_: 草稿内存索引、以 index 代替内容真源、catalogVersion 自报字段

**Hard Cutover**:
全量迁移与验收后一次性移除 TS 场景执行和 ReportV1 产出；Git 历史与旧证据保留，不在生产提供双运行时或 legacy 开关。
_Avoid_: 长期双轨、部分迁移即删除旧路径、静默删除旧证据

**Legacy Evidence Sanitizer**:
独立于生产运行时的旧 ReportV1 只读脱敏工具，位于 scripts/legacy，不被 pi 加载、不参与新模拟也不进入发布包。
_Avoid_: 生产双版本报告、以旧格式继续产出、由 dist import

**Predicate Spec**:
JSON Invariant Check 对 Shared Predicate 的纯数据调用声明，由名称、谓词标识和类型化参数构成，不携带可执行代码。
_Avoid_: 函数字符串、eval、动态 import、全局自动规则

**Predicate Registry**:
随插件发布、以 ID@version 索引的纯谓词实现及参数 Schema 集合；运行期不接受会话注册，其实现摘要是 ReportV2 证据身份的一部分。
_Avoid_: 会话注册点、全局自动规则、按事故名注册同义别名

**Field Assertion**:
对结构化证据路径施加 equals/notEquals/length/exists/absent 的纯数据比较；除 absent 外，路径缺失都意味着 failed 而非通过或类型异常。
_Avoid_: 任意表达式、缺失即不相等、静默类型转换

**Wildcard Text Match**:
仅用字面片段和 * 进行确定性文本匹配，不编译正则表达式，也不支持任意模式语法。
_Avoid_: JS RegExp、lookaround、backreference、以 includes 代替声明判据

**Scenario Reference**:
由 family/name 组成的稳定逻辑场景引用，不因 drafts/catalog 移动或文件改名而改变。
_Avoid_: 以本地路径充当规则身份、裸文件名

**Scenario Pack**:
同一 carrier 和相同 target/args/context 下两个以上 Carrier Case 的纯数据集合；共享包级字段但不允许运行时 include 或 case 覆盖目标绑定。
_Avoid_: 固定工作流模板、拓扑 DSL、隐式 run-all

**Carrier Case**:
Scenario Pack 中一个可独立选择、模拟和出具报告的 Scenario；其 reference 为 family/<carrier>--<case.name>，并与其他 case 共享 pack scenarioSha。
_Avoid_: 将整包当成一次模拟、按事故名复制模板

**Exact Case Digest**:
对应用默认值后的 target/args/results/controls/checks/expect 做规范 JSON 摘要，用于发现完全行为重复；path/meta/source/reviewRef/teeth 不参与，且摘要冲突只提示人工，不自动合并。
_Avoid_: 文本相似度判重、自动删除、自动修改判据

**Scenario Snapshot**:
一次模拟唯一消费的不可变 JSON 字节及其派生解析与编译结果；磁盘文件的后续变化只属于下一次 Scenario Snapshot。
_Avoid_: 按路径复用旧解析、运行中混用两份字节、写报告时重读补摘要

**Scenario Identity**:
区分一次 Scenario Snapshot 的位置、契约版本、内容摘要、来源目录和 Scenario Reference 的组合身份；任一维度都不能单独冒充完整证据身份。
_Avoid_: 只用文件名或 path 判版、自报 draftRevision/catalogVersion

**Teeth Control**:
证明一条 Invariant Check 能在具名缺陷或变异上精准 failed 的可重跑 Scenario 与报告引用；普通绿灯、任意失败或证据文件存在均不构成 Teeth Control。
_Avoid_: 口头有效、仅 is_err()/len()>0、仅日志文本或源码存在性

**Review Reference**:
指向独立审核评论的证据引用；审核事实必须由提升门禁外部核实，不能由 Scenario 自证。
_Avoid_: reviewed:true、自我批准、以模拟 PASS 替代独立审查

### Export Surface Governance

术语与裁决理由见 [ADR-002](docs/decisions/ADR-002-export-surface-governance.md)；本文只固定词义。

**Export Surface**:
包对外发布的具名导出集合（值与类型），按真实发布链路识别，不由所在目录自动获得合法性。
_Avoid_: 把 index 文件整体当成公共 API、按目录猜测契约面

**Scan Profile**:
同一次 census 的观察视角：default 覆盖全报告域，production 忽略只被测试引用的路径；两者不是子集关系，不能互相替代。
_Avoid_: 单次扫描代表全部、用任一 profile 的结果冒充另一 profile

**Logical Finding**:
一个导出面问题的稳定身份，由 issue 类别、规范化模块路径与导出符号（必要时再加底层声明身份）构成；行列与原始文本只是诊断。
_Avoid_: 以行号或首次出现消歧、以文本漂移当成问题消失

**Actionable Finding**:
未被公共契约、vendor parity 或受审例外覆盖、因而必须清理的 finding；它是唯一以零为终态的类别。
_Avoid_: 把原始报告条数当成债务、把可治理问题留成无主存量

**Legal Finding**:
由独立证据认定为合法的 finding，只有两类：按真实发布链保护的公共契约导出，以及受 vendor parity 约束的 vendored 导出。
_Avoid_: 白名单、整目录豁免、把契约保护说成例外

**Unclassified**:
账本里已有记录、却没有合法归宿的 finding；它与"新增"不同，同样必须为零。
_Avoid_: 默认放过、以重新贴标签代替分类

**Production Cascade**:
导出位于生产图可达的模块、而它唯一的消费者又被同一 production profile 报为未使用文件的情形；该类别由树推导、逐条冻结，且刻意不计入 legal 或 actionable。
_Avoid_: 合法豁免、历史债务、用任意死导出扩容

**Reanchor**:
对"同一 finding 换了模块或符号"的显式一对一申报，必须旧身份消失、新身份出现、类别不变、profile 不扩张，并绑定额外证据；它不是自动改名检测。
_Avoid_: 按名字相似度自动重锚、一对多/多对一、链式或成环重锚

**Census Change（受审重冻结）**:
工具、配置、入口或扫描语义变化后，对旧/新两侧原始 census 的受审记录：钉住前后 commit、保留两侧原始输出、逐项签入新增/移除/迁移。
_Avoid_: 一键重建账本、把输入漂移当成新增问题、用签名冒充白名单

**Census Build**:
census 之前对测量树的规定准备状态（如何构建、产物目录、必需产物）；未达成即拒绝分类，而不是在两种人口之间任选其一。
_Avoid_: 依赖调用者本地 dist、把"碰巧有产物"当成已准备

**Export-Surface Ledger**:
导出面治理的评审事实源：合法分类、受审例外、actionable 账本、重锚记录与重冻结证据的版本化集合；原始工具输出只是生成证据。
_Avoid_: 手改原始报告、把账本当快照自动更新
