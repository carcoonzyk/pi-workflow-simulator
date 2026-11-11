# workflow-verdict-routing — carrier sources

本目录是 R14 / R15 事故语料的固化载体（scenario pack + 单场景 + teeth 见证），把
scenarios/r14-wayfinder-loop 与 scenarios/r15-delivery 的全部腿迁成
JSON v2 契约（contract #38/#42/#43/#45）。旧 TS 模块**原样保留**，删除属 C5。

## 载体

| 文档 | 载体 | case 数 | 目标脚本 |
| --- | --- | --- | --- |
| wayfinder-a552.pack.json | wayfinder-a552 | 11 | Aether .pi/workflows/wayfinder-loop.js |
| wayfinder-a554.scenario.json | wayfinder-a554 | 1（单场景） | 同上（a554 的 args 与 a552 不同，故不同载体；cases.minItems=2 不允许单 case pack） |
| delivery.pack.json | delivery | 13 | LivingMemory .pi/workflows/lm-delivery-loop.js |

family workflow-verdict-routing 只描述失效机制（判据路由 / 派生路径 / 屏障形状 /
熔断身份，即 pi-workflow-simulator#30–#34）；carrier 描述逻辑目标载体。

## 目标锚（re-anchor 决策）

两个载体记录的是**磁盘实际字节**的 sha256（contract #42 §1）。旧 TS 模块仍记录作者时刻
摘要；两个上游脚本在此之后都前进过，且 R15 的作者时刻字节**不可恢复**（.pi/workflows 不入
Git）。按 contract #44 §Q5「任何 re-anchor 都另开明确证据决策，不做自动 codemod」：

- 证据决策票：**pi-workflow-simulator#69**（parent #48）；
- 每个载体的 source.note 同时写明「作者时刻 sha + 现行 sha + 决策票引用」，并写明字节能否取回；
- 旧 TS 模块字节不变，测试在运行时按 carrier 的 target.path+sha256 重新锚定做差分；
- 守卫：test/scenario/r14-r15-pack-contract.test.ts 断言「sha 与旧 TS 不同 ⇒ note 必须写全
  作者时刻 sha、现行 sha 与决策票引用」，静默 re-anchor 会让门禁红。

## teeth 与见证

每个 case 的 teeth.controls[0] 指向 **witnesses/ 下的已发布见证场景**：

- 见证是单场景文档（witnesses/<carrier>-mut-<case>.scenario.json），走 catalog profile，
  与目标脚本、共享 args 绑定，expect.verdict = VIOLATION；
- 引用形如 workflow-verdict-routing/wayfinder-a552-mut-clean-pass，**由产品自身的
  locator（scenarios/catalog ∪ scenarios/candidates）解析**，因此 checkTeeth 能真的重跑；
- 每个见证自身的 teeth.controls[0] 是自指（指向自己），声明「重跑我必然红在这些断言」——
  与产品 promotion 夹具的见证形状同构；
- 25 条 rerun 回执提交在 teeth/<carrier>--<case>.json（reference / caseName / verdict /
  failedChecks / declaredFailedChecks / witnessSha256 / decisionRef），随包发布；
- test/scenario/r14-r15-pack-teeth.test.ts 用真实 checkTeeth 重跑全部 25 条，逐条核对
  「实测失败集合 == 声明集合」，并核对每条回执与其自身 rerun 逐项一致（回执过期即红）。

其中两条腿是**行为级缺陷复现**（kind = defect-reproduction）：wayfinder-a552 的
stall-identity（重复机制被判 PASS）与 delivery 的 capped（封顶轮被判 PASS）；
其余 23 条是断言变异（kind = mutation，精确红在被变异的那条检查）。

## 其它守卫

- 迁移表的目录对账：两个 carrier 目录的 *.ts（除共享 definition.ts）必须与迁移表逐文件一致，
  新增腿漏迁会让 check 红（test/scenario/r14-r15-pack-migration.test.ts）；
- 断言移除：从已发布 case 删一条检查后文档仍可编译，只有 census 会红并点名；
- 选择器闭合：case 不得覆盖 target/args/context；单场景禁 --case；pack 必须选 case。

## reviewRef

当前指向 pi-workflow-simulator#64 的施工评论（9639）。**提升门禁前必须重新指向 fresh
reviewer 的 PASS 评论**（contract #38 §5：reviewRef 是证据指针，不是自证）。
