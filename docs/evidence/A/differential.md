# 双路差分对照表（pi-workflow-simulator#14 第 4 项）

## 设计

- **同一份 `runWorkflowScript`**：两条腿都走 `createSimulationKernel`（vendored `runWorkflowScript` + 注入 launch + 只拒绝的桩），
  唯一差异是外部结果来源。没有第二个内核，也没有 mock 掉内核。
- **参考腿** = `test/support/programmable-launch.ts`：responder 是每个用例里的普通代码（条件/闭包），不存在结果表。
- **模拟腿** = `test/support/table-launch.ts`：静态数据表，按 `key` + `occurrence` 精确匹配实际 Fake Launch；
  未知 selector、重复条目、已消费、未消费、非法条目均是 `TableLaunchError`（`test/differential/table-launch.test.ts` 8 条负控）。
- **比较面**（`test/differential/harness.ts` 的 `projectRun` / `compareLegs`）：outcome、value、error{name,message,kind}、
  emits、console、trace 事件序列（`open|settle|reuse|emit`，含 seq、key、occurrence、params）、
  calls（key、occurrence、openedAt、settledAt、outcome、reuses）、rawCalls（key、reused、refused、launchCallId）、
  children、unsupported；`compareLegs` 另外要求 unsupported 为空。
- **完成顺序由用例决定**：驱动（drive）对两条腿执行完全相同的动作序列（settle b → flush → settle a），
  所以完成顺序本身是被比较的事实，不是微任务运气。

## 六个用例

| # | design #4 §6 用例 | 脚本 | 驱动 | 逐项断言（两条腿各自成立） |
| --- | --- | --- | --- | --- |
| 1 | `runs.all` 先失败后成功、乱序完成 | 两个 item 的 `runs.all` + `results.map(...)` | gated 两腿；等两个 launch 打开 → settle b → flush → settle a | value 仍是**输入顺序** `[{a,ok:false},{b,ok:true}]`；`settleOrder == [b:fulfilled, a:fulfilled]`；`openedAt == [1,2]`（启动都早于完成）；失败子结果在 `runs.all` 里是值、不是整跑拒绝 |
| 2 | `runs.run` 普通子运行失败的 fail-fast | 单调用 + 其后再 `runs.run(b)` + `return` | 无（默认自动结算） | outcome `rejected`，`error.kind == child`，消息 `Run 'a' failed: a failed`；`calls.length == 1`（第二个调用从未启动）；`children == [[a,false]]`；表只声明 1 条且被消费 |
| 3 | 同 key 同 fingerprint 复用（以及不同 fingerprint 仍拒绝） | 同一 `runs.run` 两次相同 params；冲突版换 task | 无 | 复用：1 次实际 launch、`reuses == 1`、`occurrence == 1`、rawCalls = `[a,false,call-1]` + `[a,true,call-1]`；冲突：outcome `rejected`、`error.kind == script`、消息 `Duplicate workflow key 'a' used with incompatible launch params`、仍 1 次 launch |
| 4 | 一个已完成、一个 pending 时 abort | `emit` + 两 item `runs.all` | fast 的 settle 事件触发 `AbortController`（可观察事件驱动，不是墙钟） | outcome `rejected`、消息含 `aborted`；`children == [[fast,true,fast done]]`；pending = `[[slow,1]]` 且 `settledAt` 缺失、无 slow 的 settle 事件；`emits == [started]`；`settleOrder == [fast:fulfilled]`；表两条 entry 都被消费 |
| 5 | 返回值与 undefined 序列化 | 四条脚本：`return undefined` / `emit(undefined)` / `return () => 1` / `return new Date(0)` | 无（空表，断言零 launch） | `undefined → null`；`emit(undefined) → [null]`；函数返回值 `rejected` 且 `error.kind == return-serialization`；非 plain object 同样拒绝；四条两腿投影逐字段相同 |
| 6 | timeout 腿（评审 W-3：design #4 §6 的 "timeout/abort" 另一半） | 单调用 + `return result.output`，没人会结算它 | 无（两腿同一 `timeoutMs=600`，table 侧 `completion:"pending"`） | 两腿都 `simulation-error`、`error.kind == timeout`、消息含 `Workflow script timed out after 600ms`、`value == undefined`；calls 仍是 `[[a,1,pending,null]]`（watchdog 不得把 pending 改写成完成或失败）、无 settle 事件、`children == []`；表只被问一次且那条 entry 被消费 |

## 结论

- 6/6 用例在两条腿之间逐字段相同（`compareLegs` 的 `deepEqual`），并且各自成立上面列出的独立断言；
  没有一条用例只比较 ok 字段或整段轨迹快照（design #3 明确拒绝的做法）。
- 第 6 例单独成文（`test/differential/timeout-case.test.ts`）而不是塞进 `five-cases.test.ts`：
  后者是 design #4 §6 钉住的那五个用例的集合，把第六例装进去会让文件名变成一个假声明（评审 W-3）。
- 差分不调用模型、不启动真实子代理、不运行 host command、不触网：两条腿的 launch 都是纯函数夹具。
- 失败能力（UNSUPPORTED）不在差分里被抹平：`compareLegs` 要求两腿 unsupported 皆为空，
  UNSUPPORTED 的端到端证明另见 `unsupported.md`。
