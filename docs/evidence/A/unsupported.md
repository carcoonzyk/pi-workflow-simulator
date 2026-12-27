# 遗留 UNSUPPORTED 清单（A3 交付时点）

来源：`src/kernel/capabilities.ts`（A1 的空能力账本与静态 census）+ `src/contracts/verdict.ts` 的三字段 `{feature, operation, reason}`。
A3 没有新增或减少任何 UNSUPPORTED 面：它只证明这些面不会被 preflight 或 `try/catch` 洗成 PASS。

| feature | operation | 为什么拒绝 | 证据 |
| --- | --- | --- | --- |
| `runs.host` | `runs.host('key')` | 模拟器永不运行 host 命令：host step 是外部基础设施，场景无法观察或控制 | `test/kernel/unsupported-capabilities.test.ts`、`test/preflight/unsupported-end-to-end.test.ts` |
| `runs.status` | `runs.status('key')` | 需要真实 run registry；模拟器没有该注册表，也不猜子运行状态 | 同上 |
| `runs.steer` | `runs.steer('key')` | steer 要把消息送进正在跑的子运行；模拟器没有 live child | 同上（含 launch 之前就被内核拒绝的路径） |
| `mission.state` | `state.get('k')` / `state.set('k')` | mission state 是跨运行持久存储；模拟器只建模单次运行 | 同上 |
| `runs.run.resume` | `runs.run('key').resume` | keyed workflow receipt 需要在真实 run store 里查找；保留的 run id 会原样透传（design #4 §5） | `test/kernel/runs-boundary.test.ts` |
| `runs.lanes` | `runs.lanes` | lane 拓扑首版不建模；其中 stage 的 launch 仍然作为普通调用可见 | `test/kernel/unsupported-capabilities.test.ts` |
| `timer.<name>` | `read` | 模拟器用场景事件驱动完成/超时/停止；脚本自带计时器会让工作流跑在场景观察不到的时钟上 | 同名测试的 11 种读取形态 |
| `global.<base>` | `computed-member-access` | 动态 global 名无法静态解析成一个已建模能力，宁可拒绝也不猜 | 同名测试 |

## 明确**不是** UNSUPPORTED 的边界（沿用 #13 评论 8832 的分界）

- 调用**自身参数**先被内核判非法：`runs.host("ci", { kind: "bogus" })`、`runs.steer("a", "   ")`。
  内核在 trace/stub 之前抛出自己的校验错误，真机对同一脚本抛一样的错，脚本从未取得 host 面，因此是忠实复现而非假绿。
  代码落点：`src/kernel/simulation-kernel.ts` 拒绝桩上方的 “Declared boundary (review W-6)” 注释。
- watchdog 触发（`timeoutMs`）不再是普通 rejected：`resolveOutcome` 把它判成 `simulation-error`
  （design #4 §3「真实 watchdog 只防模拟器自身卡死；触发是 SIMULATION_ERROR」），
  证据：`test/differential/deadlock.test.ts` + `mutations.md` M1。

## 不在本票范围、留给后续开工的未建模项

- 跨进程真实会话恢复、真实 runId/receipt 文件、真实 commit 证据（design #4 §5，C 阶段另行审批）。
- 真实 Git / 工单 / 文件事实核验（R7）：需要显式只读事实适配器，首版不给就是 UNSUPPORTED（design #6 §5）。
- 场景 timeout / stop 控制步骤（B1）：A3 只提供「pending 不被补全」与 watchdog 语义，控制步骤本身由 B1 实现。
