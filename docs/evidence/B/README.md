# 开工 B / B6 端到端与异常路径验收证据（pi-workflow-simulator#23）

- 基线：`main` = `5a65ae8`
- 本 Lane 的实现提交：`891ca70`（`test(B6): close the outcome, UNSUPPORTED and exit-code surface end to end`）
- 本目录的提交：`git log -1 -- docs/evidence/B`（实现提交之后单独落盘证据，代码未再变动）
- 运行环境：Node `v24.18.0`，Linux x86_64；所有产物只写 `/mnt/tmp`（项目禁止 `/tmp`）

本目录只做一件事：把 #23 的六条交付变成**可复核的机器事实**——每条都有真实命令、原始输出、
落盘报告副本和对应的门禁用例。判定的真相源始终是报告与测试，而不是本文件的叙述。

## 1. 门禁

| 命令 | 退出码 | 结果 | 耗时 | 原始输出 |
| --- | --- | --- | --- | --- |
| `npm test` | 0 | `tests 360 / pass 360 / fail 0 / skipped 0` | `duration_ms 2342.6`，`WALL=2.45 s` | `raw/npm-test-green.log` |
| `npm run typecheck` | 0 | `tsc -p tsconfig.json && tsc -p tsconfig.strict.json` 均无输出 | `WALL=0.31 s` | `raw/npm-typecheck-green.log` |
| `node --test test/e2e/*.test.ts` | 0 | `tests 16 / pass 16 / fail 0` | `WALL=1.28 s` | `raw/e2e-suite.log` |

两份门禁日志头部写明 `git HEAD: 891ca70`，即日志与实现提交一一对应。
`raw/e2e-suite.log` 里每一行 `ℹ exit-*: ...` 就是下节端到端行在测试运行时打印的
真实命令行与报告路径（`node:test` 的 diagnostic 通道）。

## 2. 退出码 0/1/2/3/4：真实 bin 端到端

复现脚本：`bash docs/evidence/B/reproduce.sh`（写入 `raw/cli-<id>.log` 与
`reports/<id>/report.json`，并打印每行真实退出码）。每行命令形状相同，只有场景不同：

```bash
env -i PATH=/usr/bin:/bin HOME=/mnt/tmp/pws-b6-evidence/home \
  /usr/bin/node /mnt/tmp/lanes/b6/bin/pi-workflow-simulator.mjs \
  run /mnt/tmp/lanes/b6/scenarios/e2e/<场景> --cwd /mnt/tmp/pws-b6-evidence/project --json
```

| 退出码 | 场景 | 实际退出 | outcomeCategory | verdict | 运行时报文路径 → 归档副本 |
| --- | --- | --- | --- | --- | --- |
| 0 | `outcomes/ok-false.ts` | 0 | `expectation-matched` | `PASS` | `/mnt/tmp/pws-b6-evidence/project/artifacts/runs/ok-false/5f11779f…/20261109T214357483Z-d9bdd39a/report.json` → `reports/exit-0/report.json` |
| 1 | `outcomes/mismatch.ts` | 1 | `expectation-unmatched` | `PASS`（预测 VIOLATION 未命中） | `…/mismatch/5f11779f…/20261109T214357717Z-f2136806/report.json` → `reports/exit-1/report.json` |
| 2 | `errors/invalid-entry-scenario.ts` | 2 | `preflight-refused` | `null`（未运行，无报告） | 无产物；证据 `raw/cli-exit-2.log` |
| 3 | `unsupported/host.ts` | 3 | `unsupported` | `UNSUPPORTED` | `…/host/099bc7f8…/20261109T214358138Z-7992e03a/report.json` → `reports/exit-3/report.json` |
| 4 | `errors/unknown-call.ts` | 4 | `simulation-error` | `SIMULATION_ERROR` | `…/unknown-call/6cd3d302…/20261109T214358371Z-ac867ac1/report.json` → `reports/exit-4/report.json` |

归档副本是 CLI 当时写出的 `report.json` 原样拷贝（含真实绝对路径），没有二次加工。
`test/e2e/cli-closed-loop.test.ts` 对同一五条做更强的闭环：进程退出码、
落盘 `report.json`（含 `validateReportV1`）、以及 Codemode tool `simulate_workflow`
的结构化结果三者必须一致。

## 3. #23 逐项对照表

| # | 工单要求 | 落点 | 机器证据 |
| --- | --- | --- | --- |
| 1 | 目标 `ok:false` / throw / timeout 三形态各一场景，显式 `expect: PASS` | `scenarios/e2e/outcomes/{ok-false,throws,timeout}.ts` + `targets/*.js` | `test/e2e/outcomes.test.ts`；`raw/e2e-legs.log` 前 3 行 |
| 2 | UNSUPPORTED 面：lanes / host / status / steer / mission state / timer / 跨进程恢复 / 无适配器的真实 Git·工单·文件核验，且 catch 不能洗白 | `scenarios/e2e/unsupported/*.ts`、`targets/{surface,timer,real-facts}.js` | `test/e2e/unsupported.test.ts`；`raw/e2e-legs.log` 的 8 行 `unsupported` |
| 3 | 未命中调用 / 重复匹配 / 未消费条目 / 结果形状错误 → SIMULATION_ERROR，不冒充 VIOLATION | `scenarios/e2e/errors/*.ts`、`targets/*.js` | `test/e2e/simulation-errors.test.ts`；`raw/e2e-legs.log` 的 `simulation-error` 行；`raw/probe-return-payload.log` |
| 4 | 退出码 0/1/2/3/4 各至少一条真实 CLI 端到端，记录退出码与报告路径 | 上节五个场景 | `raw/cli-exit-*.log`、`reports/exit-*/report.json`、`raw/e2e-suite.log` |
| 5 | `docs/evidence/B/**`：命令、原始输出、报告路径、逐项对照、commit SHA、遗留 UNSUPPORTED | 本文件 + `unsupported.md` + `raw/` + `reports/` | `bash docs/evidence/B/reproduce.sh`、`node docs/evidence/B/inspect-legs.mjs` |
| 6 | 门禁全绿；留痕到 #23 | 上节门禁表 | OneDev 评论附带本文件裁决与数字 |

## 4. 目标失败 ≠ 判定（#23 第 1 条）

三条腿共用一个事实：执行边界（`execution.outcome`）与模拟判定（`verdict`）是两层。
三条腿都显式 `expect: { verdict: "PASS", failedChecks: [] }`，所以“脚本没成功就判
VIOLATION”的映射一定会红。

| 腿 | 执行边界 | 判定 | 关键断言（`raw/e2e-legs.log`） |
| --- | --- | --- | --- |
| `ok-false` | `completed` | `PASS` | 返回 `{ ok:false, error:"child reported a business failure" }` 原样保留；`lane-a@1:fulfilled` |
| `throws` | `rejected` | `PASS` | 公开拒绝保留 `the workflow rejected the change`；无 `value` |
| `timeout` | `rejected` | `PASS` | 由 `controls[0].timeout` 结束，错误文案 `Scenario timeout fired by controls[0].`；`lane-a@1:pending`、`settledAt:null` |

反向控制（证明判定真的来自 checks）：同一条 `ok-false` 场景换成一条故意失败的 check，
立刻得到 `VIOLATION`（`test/e2e/outcomes.test.ts` 末条用例）。因此上表三个 PASS 不是
“runner 硬编码 completed/rejected → PASS”，而是“check 通过”。

## 5. UNSUPPORTED 面（#23 第 2 条）

每条腿都**在脚本里 catch 掉拒绝**并把成功声明写进返回值（`claim: "PASS"` 或
`"VERIFIED"`），判定仍是 `UNSUPPORTED`。能力三元组按生产账本逐条比对：

| 腿 | 能力三元组（`feature | operation`） | 实际启动 | 脚本 catch 后 |
| --- | --- | --- | --- |
| `runs.lanes` | `runs.lanes | runs.lanes` | `lane-a.s1@1:fulfilled`（stage 仍是普通实际启动） | `runs.lanes:settled` |
| `runs.host` | `runs.host | runs.host('ci')` | 0 | `runs.host:caught` |
| `runs.status` | `runs.status | runs.status('lane-a')` | 0 | `runs.status:caught` |
| `runs.steer` | `runs.steer | runs.steer('lane-a')` | 0 | `runs.steer:caught` |
| `mission.state` | `mission.state | state.get('phase')` + `state.set('phase')` | 0 | 两次都 caught |
| `timer` | `timer.setTimeout | read` | 0 | `timer.setTimeout:caught` |
| `cross-process-resume` | `runs.run.resume | runs.run('lane-a').resume` | 0 | keyed receipt 在 admit 阶段被拒 |
| `real-facts` | `runs.host | runs.host('git')` + `('onedev')` + `('fs')` | **0（无假 launch、无假 host）** | 三问全是 `UNSUPPORTED`，脚本仍自称 `VERIFIED` |

最后一行是 #23 追加要求的落点：**无只读事实适配器时，真实 Git / 工单 / 文件核验只能走
`runs.host`，只能得到 UNSUPPORTED**。模拟器没有伪造一个成功 host 结果来把 `VERIFIED`
变成证据；报告里 `verdict` 仍是 `UNSUPPORTED`。

## 6. SIMULATION_ERROR 面（#23 第 3 条）

四项“场景数据缺陷”的实测覆盖如下。四者都不会被写成 `VIOLATION`；能产生报告的三个
（unknown-call / unconsumed-entry / duplicate-entry）在报告里就是
`"verdict": "SIMULATION_ERROR"`（见 `reports/exit-4/report.json`、`raw/e2e-legs.log`）。

| 项 | 可达性 | 证据 |
| --- | --- | --- |
| 未命中调用 `unknown-call` | 脚本启动 `ghost`，表里没有 → 拒绝 | `scenarios/e2e/errors/unknown-call.ts`；`raw/e2e-legs.log`：`launches ["ghost@1:rejected"]`、`faults ["unknown-call"]` |
| 未消费条目 `unconsumed-entry` | 表里有 `ghost@1`，脚本只启动 `lane-a`；目标正常完成、场景 check 也通过，判定仍是 SIMULATION_ERROR | `scenarios/e2e/errors/unconsumed-entry.ts`；`test/e2e/simulation-errors.test.ts`「a passing scenario check cannot mask a runner fault」 |
| 重复匹配 `duplicate-match` | **脚本无法到达**：内核在第二次实际启动之前拒绝重复 key。故在引擎缝上直接断言故障码 + 判定，并用 `repeat-key-control` 腿证明“重复 key 是内核事实、不是表缺陷” | `test/e2e/simulation-errors.test.ts` 两条用例；`raw/e2e-legs.log` 的 `repeat-key-control` 行（`lane-a@1:fulfilled`、`faults []`） |
| 结果形状错误 `invalid-entry` | 入口形状错误（既无 return 也无 throw）在 preflight 就被拒（exit 2、无判定），无法进入运行；表缝保留同一条 `ScenarioTableError` 路径，而 `duplicate-entry` 腿正是该路径的端到端实例（`kernel:null`、`SIMULATION_ERROR`、exit 4） | `scenarios/e2e/errors/invalid-entry-scenario.ts`、`scenarios/e2e/errors/duplicate-entry.ts`；`raw/e2e-legs.log` 末行 `invalid-entry` |

**边界补记（探针，不是门禁）**：runner 校验的是“结果条目”的形状，不校验 `return` 载荷本身
是否为 child-result 记录。用探针提交 `return: "not-a-record"` 时，结果是内核子运行失败
（`boundary rejected`、`failureKind child`、`Run 'lane-a' failed: undefined`），**不是**
SIMULATION_ERROR。该行为属于 `src/**` 决策，本 Lane 不改，记录在 §8 残余风险，
证据 `raw/probe-return-payload.log`（`node docs/evidence/B/probe-return-payload.mjs`）。

## 7. WCN 四件套（本 Lane 命中：新增注册表 + 新增共享谓词消费者）

- **D1 事实源**：每条腿的期望只写一次，落在腿模块导出的 `spec` 上
  （例：`scenarios/e2e/unsupported/timer.ts` 的 `spec.capabilities` /
  `spec.attempts`；`scenarios/e2e/outcomes/definition.ts` 的 `OUTCOME_CHECK_NAMES`）。
  `test/e2e/registry.ts` 直接 import 这些 `spec` 而不是重新抄一份期望，所以“声明”和
  “测到的报告”不可能各说一套。生产侧事实源未改动：能力三元组仍由
  `src/kernel/capabilities.ts` + 内核账本产生，本 Lane 只比对。
- **D2 census（双向对账）**：`test/e2e/registry-census.test.ts` 以**目录树**为域枚举
  `scenarios/e2e/**/*.ts`（排除 3 个共享 `definition.ts`），与注册表双向对账：
  authored 模块 17 = 已注册腿 16 + 1 个声明为“故意畸形”的 `invalid-entry-scenario.ts`；
  缺口 0、陈旧行 0。另：共享谓词 `launch` 新增消费者 2 个
  （`scenarios/e2e/{outcomes,errors}/definition.ts`），已在
  `test/checks/predicates-census.test.ts` 登记，消费者 2 / 已接线 2 / 缺口 0。
- **D3 域证明**：普查域由 `authoredModules()` 递归遍历 `scenarios/e2e` 得到，不是写死的
  文件列表；同文件的反证用更深路径（`future/…/leg.ts`）与域外路径
  （`r7/ghost.ts` 被报为陈旧行）证明“按树判定”而不是“按目录名匹配”。共享谓词普查
  本身另有 `scenarios/**` 与 `test/**` 的全域断言（B5 交付），本 Lane 未削弱。
- **D4 缺席反证**：`raw/mutation-M1-registry-census.log` —— 只从注册表删掉
  `{ id: "timer", … }` 一行，两条普查用例立刻红并点名
  `unsupported/timer.ts: unregistered leg module`；原子还原后
  `test/e2e/registry.ts` 的 sha256 与变异前一致（`b07926da…`）。

跨边界点：`T` — 腿的期望/报告均为类型化数据（`UnsupportedLegSpec`、`ReportV1`），无裸字符串进报告；
`E` — 唯一入口 `runScenario`（in-process）与 `bin/pi-workflow-simulator.mjs`（进程边界），测试不绕开；
`G` — 0 个未闭合点；唯一出域改动是 `test/checks/predicates-census.test.ts` 的两行登记（见 D2），属
共享谓词普查要求的接线，未触及 `src/**` 与其它 `scenarios/r*`。

## 8. 遗留 UNSUPPORTED 与残余风险

见 `unsupported.md`（能力面清单与“不是 UNSUPPORTED 的边界”）。本 Lane 新增的两条残余风险：

1. **结果载荷形状未校验**（探针见 §6）：`results[].return` 不是 child-result 记录时，
   表现为内核子运行失败而不是 SIMULATION_ERROR。需要 `src/scenario/table.ts` 决策，
   属后续 lane。
2. **`duplicate-match` 无法端到端产生报告**：内核在第二次实际启动前拒绝重复 key，
   因此该项只能“引擎缝断言 + 可达性反证”，不能要求它出现在某份 report.json 里；
   强行制造第二次启动只会得到假证据。

## 9. 复现

```bash
cd /mnt/tmp/lanes/b6
bash docs/evidence/B/reproduce.sh                 # 五个退出码 + 原始输出 + 报告副本
node docs/evidence/B/inspect-legs.mjs             # 16 条腿 + 1 条畸形夹具的机器矩阵
node docs/evidence/B/probe-return-payload.mjs     # §6 边界探针
npm test && npm run typecheck                     # 门禁
```
