# 真实恢复场景的隔离与人工批准（v0.1）

**结论先写**：模拟器里的一次 `PASS` 不是执行授权。真实恢复实验需要**独立隔离环境** +
**一次一签的人工批准**；本仓库当前**没有**任何真实恢复实现，也不打算在 v0.1 里加，
所以本文规定的是"将来要动真实环境时必须先满足什么"，不是使用手册。

相关裁决：设计 #7 §5（证据保留与分享）、§6（事故到场景的闭环）、规划 §7 第 5 条
（"真实恢复场景必须有单独隔离方案与显式人工批准，不能由模拟 PASS 自动触发"）、
`docs/evidence/B/unsupported.md` §3（跨进程恢复与真实事实适配器留给后续）。

## 1. 默认不碰真实环境：这是被机器守住的结构事实

不是"约定不派发"，是**代码里没有派发通道**，且由 `npm test` 里的结构性守卫持续检查：

- `test/guards/no-real-dispatch.test.ts` 用 `test/guards/dispatch-scanner.ts` 的
  `scanAuthoredSources()` 解析 `src/` 下所有 Node 可直接加载的文件
  （`test/guards/ast.ts` 的 `SCANNED_EXTENSIONS = .ts .mts .cts .js .mjs .cjs`，加上 manifest
  声明的 vendored 区域），命中以下任一条即失败：
  - 模块 specifier：`child-process`（`node:child_process`）、`http-client`
    （`node:http|https|net|dgram|tls`）、`host-extension`（`@earendil-works/*`）、
    `upstream-package`（`pi-subagents`）、`dispatch-enabler`（`node:module`、`node:vm`）；
  - 网络原语：裸 `fetch(...)`、`new WebSocket(...)`，以及经 `globalThis/window/global/self`
    取到的 `fetch/WebSocket/XMLHttpRequest/EventSource`，还有 `process.getBuiltinModule(...)`；
  - **解析不了的文件、静态不可判定的 specifier 也算 finding**（fail closed，不是跳过）。
- `bin/pi-workflow-simulator.mjs` 由 `test/cli/launcher.test.ts` 用同一个扫描器检查（同样零 finding）。
- 因此 `src/cli/sanitize.ts`（共享版导出）也在同一域内：它只读文件、只写两个导出文件，
  没有网络、没有工单写入。这一点不靠自述，靠上面这条守卫。

结论：**模拟器本身不能执行真实恢复**。真实恢复只会发生在由人主持的、本仓库之外的受控环境里，
并通过下面的隔离与批准流程。

## 2. 隔离要求（每次实验的最低配置）

| 要求 | 具体做法 | 为什么 |
| --- | --- | --- |
| 独立工作树 / 隔离目录 | 实验根目录 `/mnt/tmp/recovery/<日期>-<run-slug>/`；不复用被调查仓的现有工作树；不复用本仓库的 `artifacts/` | 实验产物不能与被调查仓或模拟证据混在一处（项目禁止 `/tmp`） |
| 源仓只读 | 用冻结副本 / 只读挂载；实验期间**不修改、不 `git pull`、不 `reset`、不重建**被调查脚本与产物 | 事故脚本是证据；原地改写会毁掉"当时到底发生了什么" |
| 独立 run id / 独立运行目录 | 每次实验一个新 run id，产物只写本次目录；不覆盖上一次（模拟器侧同一规则：`src/report/write.ts` 拒绝覆盖已存在产物） | 一次批准 = 一次执行 = 一份证据 |
| 独立 HOME 与最小环境 | 用白名单环境启动，例如 `env -i PATH=/usr/bin:/bin HOME=<隔离 home> ...`（做法与 `docs/evidence/B/reproduce.sh` 相同） | 防止读到开发者 `~/.pi`、个人配置或缓存，把"环境巧合"当成事实 |
| 无生产凭证 | 实验环境不注入生产 token/密钥；共享材料走 `sanitize` 导出并遵守 `removed-fields.md` 的保留项 | 事故投稿不得含凭证（设计 #7 §5） |
| 不自动重跑 | 失败就停下记录；重试也算一次新实验（新 run id、新批准） | 自动重跑会把"这一次为什么失败"洗掉 |
| 不自动投稿 | 工单由人更新；模拟器与 `sanitize` 都不建单、不发评论 | 设计 #7 §5、全局 `~/.pi/agent/APPEND_SYSTEM.md` §6 |

## 3. 显式人工批准流程

批准是**人的一次签名**，不是一次工具调用、不是一次模型判断、更不是一次模拟判定。
建议按下面五步留痕（可直接复制成工单评论）：

1. **P1 申请**：要验证哪条不变量、为什么现有模拟证据不够、最小的预期副作用是什么、
   失败如何回滚。写明"这不是授权请求，先说清目的"。
2. **P2 隔离证据**：隔离根目录绝对路径、源仓只读的证明方式、本次 run id、
   环境白名单、**将要执行的完整命令行**（含所有绝对路径）。
3. **P3 批准**：批准人（真实账号，非模型）在明确时间窗内一次性授权这一次执行；
   授权写明"仅此一条命令、仅此一次"。
4. **P4 执行**：只跑已批准的那条命令；记录开始/结束时间、stdout、stderr、退出码；
   不并发、不临时改参数、不改脚本。
5. **P5 归档与回写**：产物路径、报告路径、结论、与对应模拟场景的互引关系；
   回写工单由人完成。

批准记录模板：

```yaml
approved_by: <账号>
approved_at: <ISO8601>
scope: one-run                      # 一次性；不可复用到下一次
command: <完整命令行，含绝对路径>
isolated_root: /mnt/tmp/recovery/<slug>
source_readonly: <冻结副本路径 / 只读挂载说明>
run_id: <本次实验 id>
expected_effect: <最小预期副作用 + 若超出如何中止>
rollback: <回滚步骤>
evidence: <stdout/stderr/退出码/产物路径>
```

## 4. 为什么"模拟 PASS"永远不构成批准

三个层次，任一层不成立都不能当授权：

1. **语义层**：`verdict` 只是场景内不变量的结论（`CONTEXT.md` 的 Simulation Verdict），
   `expectation` 只是"这次复现是否符合预期"。两者都不是外部世界的事实。
2. **机制层**：模拟器注入的是 Fake Launch，`runs.host` / `runs.status` / `runs.steer` /
   `mission state` / 跨进程恢复都未建模，触碰即 `UNSUPPORTED`；没有只读事实适配器时，
   真实 Git/工单/文件核验也只能落 `runs.host`，同样 `UNSUPPORTED`
   （`test/scenarios/unsupported/real-facts.ts`，证据 `docs/evidence/B/unsupported.md` §1；
   #66 把该夹具树整体搬进 test 领地，见 `docs/evidence/C/hard-cutover.md` §2）。
   换句话说：PASS 能证明的东西，恰好**不包含**"真实环境里会发生什么"。
3. **结构层**：`src/**` 里没有任何真实派发通道（§1 的守卫），所以一次模拟连"顺手执行"的
   能力都没有。任何"PASS 后自动真实执行"的设计都必须先推翻这条守卫，那本身就是需要
   重新设计评审的事，不是配置开关。

可操作的推论：

- 自动化里**不要**把 `outcomeCategory === "expectation-matched"`、`exitCode === 0`
  或 `verdict === "PASS"` 映射成"批准执行"。这正是设计 #7 §4 的原话：
  "PASS 只代表场景内不变量，不授权真实执行"。
- 反过来，模拟 `VIOLATION` 也不授权"自动修复"或"重跑真实工作流"：它是缺陷仍然存在的证据。
- 批准只能写在批准记录里（§3 模板），且只对那一条命令、那一个 run 有效。

## 5. 与工单的关系

1. 真实事故先进入**所属项目**的 OneDev 工单（人工），保留原脚本、args、运行标识与事件证据。
2. 是否归一化成模拟器场景由 `pi-workflow-simulator` 项目统一评估；不是每个真实失败都变成功能。
3. 场景建好后人工回写源事故：场景路径、目标摘要、报告路径、精准失败 check、修复版结果。
4. 真实恢复实验的证据**不并入**模拟器报告：两边用路径互引，各自独立可复核。

## 6. 当前实现缺口（明确挂账，不在 v0.1 补）

- 跨进程真实会话恢复（真实 runId / receipt 文件 / keyed receipt 查找）：`UNSUPPORTED`，
  模拟只能证明"工作流请求了恢复以及保留了哪些结果"。
- R7 真实锚点核验（真实 Git 提交、工单版本、文件事实）：没有只读适配器，一律 `UNSUPPORTED`。
- 真实子代理 / 模型 / 工具 / worktree / host command：永不因模拟而执行。

需要这些能力时另开设计票（R7），不得在 v0.1 的施工里顺手实现。
