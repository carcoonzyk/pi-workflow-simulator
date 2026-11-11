# workflow-verdict-routing — carrier sources

本目录是 R14 / R15 事故语料的固化载体（scenario pack 与单场景），把
`scenarios/r14-wayfinder-loop` 与 `scenarios/r15-delivery` 的全部腿
迁成 JSON v2 契约（contract #38/#42/#43/#45）。旧 TS 模块**原样保留**，删除属 C5。

## 载体

| 文档 | 载体 | case 数 | 目标脚本 |
| --- | --- | --- | --- |
| `wayfinder-a552.pack.json` | `wayfinder-a552` | 11 | Aether `.pi/workflows/wayfinder-loop.js` |
| `wayfinder-a554.scenario.json` | `wayfinder-a554` | 1（单场景） | 同上（a554 的 args 与 a552 不同，故不同载体；contract #43 的 cases.minItems=2 不允许单 case pack） |
| `delivery.pack.json` | `delivery` | 13 | LivingMemory `.pi/workflows/lm-delivery-loop.js` |

family `workflow-verdict-routing` 只描述失效机制（判据路由 / 派生路径 / 屏障形状 /
熔断身份，即 pi-workflow-simulator#30–#34），carrier 描述逻辑目标载体。

## 目标锚（重要）

两个载体记录的是**磁盘实际字节**的 sha256（contract #42 §1：target 摘要来自实际字节）。
旧 TS 模块仍记录作者时刻的摘要；两个上游脚本在此之后都改动过，因此 TS 侧跑差分时由测试
按载体记录的 path+sha 重新锚定（contract #44 §Q5 禁止自动 codemod 改写旧场景）。
R14 的作者时刻字节仍可从 Aether 仓历史 `9a91732` 取回；R15 的作者时刻字节不可恢复
（`.pi/workflows` 不入 Git），所以本目录只以现行字节为准。

## teeth

每个 case 的 `teeth.controls[0]` 指向 `scenarios/drafts/r14-r15-teeth/` 的同名
`mut-<case>` 见证：

- `kind: "defect-reproduction"`：载体真的跑偏（`wayfinder-a552--stall-identity`
  的重复机制被判 PASS、`delivery--capped` 的封顶轮被判 PASS），失败集合是
  该机制在 JSON 侧的全部断言行；
- `kind: "mutation"`：其余 case 用一次断言变异，失败集合精确等于被变异的那一条检查。

`test/scenario/r14-r15-pack-teeth.test.ts` 用真实 rerun 核对声明集合与实测集合；
`test/scenario/r14-r15-pack-migration.test.ts` 用真实 rerun 核对每条腿的
execution outcome / calls / verdict / failedChecks 与旧 TS 腿逐项相等。

`reviewRef` 当前指向 pi-workflow-simulator#64 的预授权评论（9634）。**提升门禁前必须
重新指向 fresh reviewer 的 PASS 评论**（contract #38 §5：reviewRef 是证据指针，不是自证）。
