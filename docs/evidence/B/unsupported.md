# 遗留 UNSUPPORTED 清单（开工 B / B6 交付时点）

来源：`src/contracts/verdict.ts` 的三字段 `{feature, operation, reason}` 与
`src/kernel/capabilities.ts` 的账本/静态普查（A1 交付，本 Lane 未改动 `src/**`）。
本文件记录 **B6 时点**这些面在端到端证据里的实际表现，以及明确**不属于** UNSUPPORTED 的边界。

## 1. 本 Lane 逐条实测的能力面

全部有真实场景（`scenarios/e2e/unsupported/**`）与 `test/e2e/unsupported.test.ts` 断言；
脚本都在 `try/catch` 里吞掉拒绝并声明成功，判定仍为 `UNSUPPORTED`。

| feature | operation | 为什么拒绝 | 端到端证据 |
| --- | --- | --- | --- |
| `runs.lanes` | `runs.lanes` | lane 拓扑首版不建模；其中 stage 的 launch 仍是普通实际启动（`lane-a.s1@1:fulfilled`） | `unsupported/lanes.ts` |
| `runs.host` | `runs.host('ci')` | 模拟器永不运行 host 命令；host step 是外部基础设施 | `unsupported/host.ts` |
| `runs.status` | `runs.status('lane-a')` | 需要真实 run registry；不猜子运行状态 | `unsupported/status.ts` |
| `runs.steer` | `runs.steer('lane-a')` | 没有 live child 可投递消息（无前置 launch 时由内核自身先拒，再经 trace 记账） | `unsupported/steer.ts` |
| `mission.state` | `state.get('phase')` / `state.set('phase')` | mission state 是跨运行持久存储，模拟器只建模单次运行 | `unsupported/mission-state.ts` |
| `timer.setTimeout` | `read` | 脚本自带计时器会让工作流跑在场景观察不到的时钟上；由静态普查在运行前记账 | `unsupported/timer.ts` |
| `global.<base>` | `computed-member-access` | 动态 global 名无法静态解析成已建模能力，宁可拒绝也不猜 | 由 `test/kernel/unsupported-capabilities.test.ts` 覆盖（A1） |
| `runs.run.resume` | `runs.run('lane-a').resume` | keyed workflow receipt 需要在真实 run store 查找；admit 阶段直接拒绝，不启动 | `unsupported/cross-process-resume.ts` |
| `runs.host` | `runs.host('git')` / `('onedev')` / `('fs')` | **无只读事实适配器**：真实 Git 提交、OneDev 工单、真实文件核验只能落到 host，而 host 不建模。R7 适配器按 #23「不做什么」不在本期 | `unsupported/real-facts.ts`；启动数 0，三个问题全 `UNSUPPORTED` |

## 2. 明确**不是** UNSUPPORTED 的边界（沿用 #13 评论 8832 与 B1/B2 口径）

- **调用自身参数先被内核判非法**：`runs.host("ci", { kind: "bogus" })`、
  `runs.steer("a", "   ")`。内核在 trace/stub 之前抛出自己的校验错误，真机同错；
  这是忠实复现，不是“模拟器不支持 host”。
- **watchdog 触发**：`timeoutMs` 只防模拟器自身卡死，触发是
  `SIMULATION_ERROR`，不是场景 timeout，也不是 UNSUPPORTED。
- **场景 timeout / stop 控制步骤**：B1 已实现，属正常执行事实（`rejected`），
  由场景 checks 决定判定；见 `scenarios/e2e/outcomes/timeout.ts` 与 R5。
- **目标 `ok:false` / throw / timeout**：是执行边界事实，**不自动**是
  VIOLATION，也不是 UNSUPPORTED；见 `scenarios/e2e/outcomes/*`。
- **表/控制数据缺陷**（unknown-call、unconsumed-entry、duplicate-entry、
  invalid-entry、control-*）：是 `SIMULATION_ERROR`，不是 UNSUPPORTED；
  见 `scenarios/e2e/errors/*`。

## 3. 留给后续开工（C 阶段）的未建模项

- **R7 真实锚点核验**：真实 Git / 工单 / 文件事实需要显式只读适配器（`anchor_check`、
  工单版本、提交存在性）。本期不实现；没有适配器时一律 UNSUPPORTED（§1 最后一行）。
- **跨进程真实会话恢复**：真实 runId / receipt 文件、keyed receipt 查找、真实 commit
  证据。本期只能证明工作流**请求**了恢复以及保留了哪些结果，不能声称真实会话已恢复。
- **真实子代理 / 模型 / 工具 / worktree / host command**：永不因模拟而执行；本 Lane 的
  `real-facts` 腿证明没有伪造这类证据。

## 4. 本 Lane 记录的两条能力边界（非 UNSUPPORTED，但会误导读者）

1. `results[].return` 的**载荷形状**未被校验：不是 child-result 记录时表现为内核子运行
   失败（`boundary rejected / failureKind child`），不是 `SIMULATION_ERROR`。
   证据 `raw/probe-return-payload.log`（`docs/evidence/B/probe-return-payload.mjs`）。
2. `duplicate-match` **无法通过脚本到达**：内核在第二次实际启动前拒绝重复 key
   （`Duplicate workflow key '…' used with incompatible launch params.`），因此它只能
   在引擎缝证明；`repeat-key-control` 腿把“重复 key 是内核事实”固定下来。
