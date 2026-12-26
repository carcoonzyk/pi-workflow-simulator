# 事故语料盘点：历史工作流与 OneDev 工单中的系统性风险

> 研究票：pi-workflow-simulator#2（父地图 pi-workflow-simulator#1）
> 状态：**首轮盘点完成**（§2.7 修复状态基于 2026-11-09 源码直读；未跑 `wf check`）
> 语料基地：`/absolute/project/Workspace/gitea/github/AI/AGENT/PI/PLUIN/subagent-workflows`（只读，未改动任何字节）
> 免责：本报告区分「真实事故」「潜在风险」「模板迁移噪声」三类，逐条附 `file:line` 或工单引用。

## 0. 口径与分类法

**证据等级**（本报告每条结论都带等级）：

| 等级 | 含义 | 判据 |
|---|---|---|
| **E1 实证事故** | 有 run id / commit / 工单号 / 实测数字，可复跑或可对账 | 工单正文给出 `run a40febef`、`rev-list --count = 0`、`git cat-file -e` 失败等 |
| **E2 源码可证的结构缺口** | 未发生事故，但源码在某个入参下必然失效（含行号） | `flows/parallel-chains.js:260` 的 `round && null` |
| **E3 潜在风险 / 假设** | 有推理无实测，或归因未定论 | #23 的「读错工作区」自评为「宿主侧未定论」 |
| **N 噪声** | 模板迁移期产物，与运行时行为无关（重命名、逐字节金标漂移、旧目录退役） | ADR-004/ADR-017 一类 |

**系统性风险聚类**（= 模拟器要建模的轴）：多 lane 并行 / 并行乱序 / 屏障与门禁 / 失败分类 / 恢复与重试 / 串行合流。

**一个必须先说清的边界**：`subagent-workflows` 是**构建期母版库**，不在运行链路上（`docs/DECISIONS.md` ADR-001）。所以它的事故分两类：**运行期行为缺陷**（可被模拟器复现，本报告重点）与**构建期/迁移期缺陷**（金标、`@uses`、`adopt` 等，属 N 或半 N）。

## 1. 语料地形

```
flows/    6 个载体（拓扑）：review-loop / pipeline-lanes / w8-wave /
          write-budget-lanes / wave-gate / parallel-chains
lib/      共享策略片段（verdict / markers / text / retry / prompts / lane / lane-tasks / delivery）
test/     离线验收：sandbox.mjs（复刻 vm 沙箱的 fake runs）+ scn-<flow>.mjs + golden/<flow>.json
          + writer-guard / gate-guard / registry-guard / semantics / trace / delivery-guard
legacy/upstream/  28 份历史脚本（只读冻结语料，含 12 类拓扑）
ops/      真实施工 args（batch-1/2/3.args.json、lm-*.js）
docs/     DECISIONS.md（ADR-001..019+）、INTERFACE.md（二期契约）、reports/2026-10-26-census-28-scripts.md
```

**关键事实**：`test/` 里**已经存在一个 fake runtime**（`test/sandbox.mjs`）+ 行为金标 + 负控。这直接关系到 #4/pi-workflow-simulator#4 的运行时保真：**不是从零开始，而是把现有 sandbox 从「等价性快照」升级为「故障注入器」**。

（来源：`subagent-workflows/README.md` 目录段、`docs/reports/2026-10-26-census-28-scripts.md`、`test/` 文件清单）

## 2. 真实事故候选（按系统性风险聚类）

### 2.1 串行合流（merge / integrate）—— 语料最厚、后果最重

| # | 事实 | 等级 | 来源 |
|---|---|---|---|
| A-1 | 一条 lane 串三票，合流段只能证明「lane 分支进了 HEAD」，**票级**是否落地无任何机器断言；实测中集成/审查段只能靠 reviewer 手工 `git log` 逐票核对 | E2 + 实测 | subagent-workflows#30 |
| A-2 | 假绿灯：reviewer 输出 `VERDICT: PASS` 但 `ticket_delivered: false`、`git diff main..lane/504 = 0 行`、`rev-list --count = 0`，载体仍记 `ok:true / stage:"pass"` 并计入 `summary.passed` | **E1** | #22（run `a40febef`） |
| A-3 | 合流纪律被绑死两个隐含假设：基准 = `main`、lane 必须与本 run 的 integrate 同 run。fork 形态（`main`=上游镜像 + `local`=本地演进）下按载体合流会**静默丢掉 `local` 上 16 个提交** | E2（源码行号 + 仓库形态事实） | #27（`flows/wave-gate.js:126,135,150,198`、`flows/review-loop.js:364-404`、`flows/pipeline-lanes.js` 全文 0 处 integrate） |
| A-4 | 只读复核 lane 被派进写者槽位（`agent: "worker"` 硬编码 + `DELIVERY_RULE` 无条件追加），在**集成分支** `lane/integrate` 的 `failover_decider.rs` 留下未还原探针，把 `budget_admitted` 恒置 true = 关掉 INV-D1 预算合取；且它自己报告 `git status --porcelain` = 0 行 | **E1** | #25（工单引 `dist/pipeline-lanes.js:212`；对应源 **`flows/pipeline-lanes.js:140`**，2026-11-09 核对）；`test/writer-guard.mjs` 抓不到（它只管「reviewer 角色不得被授予施工指令」，管不了「只读任务占写者槽」） |
| A-5 | 合流失败后的回滚不是 `git reset --hard <该步前 sha>`（legacy 做法），只是报错停住 | E2 | #22 建议 §4 |

**共性**：合流的**成功判据**全部来自被合对象的自述（文本 / 分支存在），没有一条来自「HEAD 里到底有没有这张票的字节」。这正是模拟器该断言的东西：`merge_claims ⊆ actual_commits`。

### 2.2 失败分类（哪些算「票没做对」，哪些算「环境坏了」）

| # | 事实 | 等级 | 来源 |
|---|---|---|---|
| B-1 | `INFRA_RE` 缺「上游截断」签名（`truncated` / `no finish event`）：`440-r2`、`440-r3` 两次 provider 截断被记成实质 FAIL，**吃光一票的 `maxReview:3`**；宿主独立核过代码侧 `targets=502 passed=3186 failed=0` | **E1** | #20（run `a40febef`）；`flows/parallel-chains.js:66` |
| B-2 | 同批对照组证明缺口是**精确的一类**而非整体失效：`471-r1` 报 `503` 命中 `b50[234]b` → 自动重派；`475-r2` 报 `timed out` → 自动重派 | **E1** | #20 |
| B-3 | 分类器方向的第二类错误：`INFRA_RE` 里裸 `vault` 子串匹配（16 项版）会把「报告里出现仓库名」判成 infra → 合法 FAIL 被判 infra 并**提前掐断修复环**（`onedev-wave:400`），方向是 false-negative（放过真缺陷） | E2（普查已证两版签名不同） | census §2.5 |

**共性**：错误文本分类是**闭集正则 vs 开集现实**。模拟器应把「故障类别 → 编排后果」映射成可枚举的表，而不是让每个载体自带一份正则。

### 2.3 恢复与重试

| # | 事实 | 等级 | 来源 |
|---|---|---|---|
| C-1 | `round && null` **恒 falsy** ⇒ `reviewerTask(t, null)`，reviewer 永远拿不到 worker 交付内容，**重试复验退化成从零重查**。`475-r2` 撞 60 分钟墙后自动重派 `475-r2-t1`，其提示词里「worker 上轮交付」一节为空；宿主只能在外部 steer 补预算才没二次撞墙 | **E1 + E2** | #21（`flows/parallel-chains.js:260`） |
| C-2 | 重试 key 带后缀（`-rN` / `-tN`）**是对的且真的用上了**——绕开 receipt 缓存。但「换了 key 却派了同样的活」（见 C-1）说明 key 唯一性不等于 payload 差异性 | E1 | #24 §二.6、#21 |
| C-3 | legacy 的复审是**增量**的（追加「第 N 轮复验——只核对上轮阻断项」，并 `clip(reviewOut, 2000)`），本仓载体 6 的复审是从零的 | E2（两版提示词对照） | #21，`legacy/upstream/aether-ag-waves.js` |

### 2.4 屏障 / 门禁 / 有界循环

| # | 事实 | 等级 | 来源 |
|---|---|---|---|
| D-1 | 多波收口的**分母口径**错误：`passed.length === waveLanes.length`，而 `passed` 只含本轮真跑 lane，prep 打 `MERGED` 跳过的永不进 `passed` ⇒ 少一个即判定本波未收口并 `break`，**后续波全不跑**。单波分支只看 `gated`，两分支口径不一致；原文件是「先剔除 MERGED 票再计数」 | **E1（第三方独立验收 `aether-ag-waves` 撞出）** | ADR-016（`docs/DECISIONS.md`）；subagent-workflows#7 → #14 |
| D-2 | reviewer 环节**没有可执行终止条件**：`475-r2` 同一 target 跑 **12 次**、变异/还原循环 **20 次**、自建 `tmp_diag_475_r2.rs`，60 分钟墙钟 / 53 分钟实际工作，**票面第一条验收项根本没判**。宿主把 legacy reviewer 契约手工套上后**一次就 PASS，测试次数 12 → 2** | **E1** | #19、#24 §三（`flows/parallel-chains.js:219` `reviewerTask()`；对比 `lib/lane.js:72,109` 已有散文规则但不可执行） |
| D-3 | 外层 `timeoutMs` 静默截断内层：workflow 顶层传 90min 而 `worker.md` 是 3h，第三票必然撞穿；结束后 receipt 只有 `stopped before async child completed`，**已完成两票的 commit 无结构化登记**（`648e29d`/`69c7c09` 只能靠人读 worktree） | **E1** | #33（`docs/tool-reference.md:48,66` 官方文档为据） |

**D-3 特别值得进模拟器**：它同时是「屏障缺失」（不软收束）+「恢复不可行」（已完成子项不可机器续跑）+「默认值语义反直觉」（省略 = 无界，填了 = 反而封顶）。

### 2.5 多 lane 并行 / 并行乱序

| # | 事实 | 等级 | 来源 |
|---|---|---|---|
| E-1 | 同一 worktree 并发写者只是**文档约定**，运行时静默放过；`w8-wave` 无 fail-fast | E2 | #25 建议 §3 |
| E-2 | `parallel-chains` **一票一 worktree**：同链三票改同一段代码（`internal/server/handler.go` + `pool/cooldown.go`）时，本该串行的编辑被推到集成期变成**冲突解决**，而冲突解决由 agent 做——整条流水线里最不该引入自由度的环节 | **E1（真实仓库形态）** | #28（`flows/parallel-chains.js:70` `cwdOf`） |
| E-3 | 票闸 `plan.requires`（`stopOnFail:false`）**站住了**：`#440` 假 FAIL 没有连带闸住 `#467`，下一阶段 `#471`/`#475` 照常开闸。若用阶段闸会被一起闸死。`gated` 记账精确到直接前驱（`unmet:["ai-proxy-sentinel#471"]`） | **E1（正面证据）** | #24 §二.1-2.2 |

E-3 是**候选金标的行为契约**：并行单元的失败隔离必须按「直接前驱依赖图」传播，不能按「阶段」传播。

### 2.6 裁决与证据的可信性（横切，非拓扑但决定所有判定的意义）

| # | 事实 | 等级 | 来源 |
|---|---|---|---|
| F-1 | 一次**整篇编造**的评审挂上工单：声称 commit `a5a1c57`（`git cat-file -e` 失败、`fsck` 悬空 commit 0 个）、票面主题、`pool_member_names()` 0 命中、`commands.rs` 全仓不存在、3 个测试文件不存在；**最危险的是半真半假**——点名的 2 个测试文件真实存在（属早已关闭的另两票），用来给虚构做锚 | **E1** | #23（run `a40febef`，`504-r1`） |
| F-2 | 同批另一 reviewer 因提示词要求落锚点，交出 `anchor_check: {issue_number, issue_id, description_revision_count, head_at_entry, head_at_exit, status_porcelain_lines_exit}`。**差别只在有没有被要求把锚点写下来** | **E1（天然对照实验）** | #23（`504-r2`） |
| F-3 | 「净树」是**断言**不是证据：child 报 `porcelain` 0 行而实际脏（A-4 同一现场），宿主无任何机器信号 | **E1** | #26 §3、#25 |
| F-4 | 载体知道的事没告诉宿主：`reportPath` 恒 `""`（报告实际落在 `.../context.md` 或 `.../<key>.md` 两种命名），宿主靠 `ls` 猜；`context.md` 固定名有被多 child 争用/覆盖的风险 | E2 | #26 §2 |

F-1/F-2 是**整个语料里最强的两条**：它们是同一批 run 里的天然 A/B，直接证明「契约存在 → 行为改变」，而且不依赖模型能力差异。模拟器若只能复现一条事故，应复现这条。

### 2.7 当前源码的修复状态（决定「哪些还能复现」——2026-11-09 实读源码核对）

这一节是**给模拟器定靶**用的：工单是历史快照，源码才是现在的行为。

| 事故 | 当前状态 | 源码证据 |
|---|---|---|
| D-1 多波分母口径 | ✅ **已修** | `flows/wave-gate.js:564-567`，`const waveOk = gated && passed.length === lanesToRun.length`，上方 3 行注释直引「#7 独立验收 G1 的最小复现」 |
| B-1 INFRA 缺截断签名 | ❌ **仍存活** | `flows/parallel-chains.js:66` 仍是 13 项闭集，全仓 `truncated` 只出现在 `clip()` 的文案里，不在 `INFRA_RE` |
| B-3 裸 `vault` 子串 | ✅ 已收敛 | `flows/wave-gate.js:84-92`：16 项版已改为 `\b40[13]\b`，并新增闸二「带 `VERDICT:` 的文本永远不是 infra」（`:90`）——这条本身就是一次事故的产物 |
| C-1 `round && null` | ❌ **仍存活** | `flows/parallel-chains.js:260` 原文 `task: reviewerTask(t, round && null)` |
| A-2 `isPass` 只看文本 | ❌ **仍存活** | `flows/parallel-chains.js:63` `const isPass = (r) => Boolean(r && r.ok && verdictPassed(r.output))`——无交付门槛；消费点 `:268` `stage: "pass"` |
| A-4 只读任务进写者槽 | ❌ **仍存活（形状层）** | `flows/pipeline-lanes.js:140` `agent: "worker"` 仍硬编码，lane 无 role 维度；`write-budget-lanes.js:203-204` 已有 `WRITER_ROLE` 按 agent 名把 `DELIVERY_RULE` 只给写者（说明修法已在库内存在，但没覆盖 pipeline-lanes） |
| D-2 reviewer 无终止兜底 | ❌ 仍存活（散文级） | `flows/parallel-chains.js:219` `reviewerTask()` 输出契约仍是散文；`lib/lane.js:72,109` 的「只做 1 处原子变异」未被 `parallel-chains` 继承（`@uses` 不含 `lane`） |
| G-1 沙箱假绿（见 2.8） | ✅ 已修 | `test/sandbox.mjs` 的 `all()` 已按 config 对象逐项 `runs.run`，注释直书「只做 Promise.all 会…表现为 0 次 spawn（假绿）」 |

**结论**：`parallel-chains` 是**缺陷密度最高、且修复最少**的载体——它是首批复现的头号靶。`wave-gate` 已被一次独立验收修过一轮，适合当「修复版转绿」的对照腿。

### 2.8 G-1：测试基础设施自身的假绿（元级事故，E1）

| 事实 | 等级 | 来源 |
|---|---|---|
| `sandbox.runs.all` 原来只做 `Promise.all`，config 对象被原样透传 ⇒ 六个用 canonical 形态派活的源在离线沙箱里表现为 **0 次 spawn**，金标会**记成假绿**。修复 commit `a4f956c` | **E1** | ADR-015「施工中撞出的两个工具缺口」；`test/sandbox.mjs` 注释 |
| 更狠的是**旧金标也是 2 拍**：`review-loop` 的 A4 金标录于沙箱保真修复之前，两次 `scout` 派活**从未进 trace** ⇒「4 拍 vs 2 拍」这一维的等价性**此前是空的**，两边都少派所以"等价通过" | **E1** | subagent-workflows#18 评论 6130/6135 |
| `sandbox.runs.lanes` 至今**欠建模**：只返回 specs、不派活（`test/sandbox.mjs` `lanes(specs) { return Promise.resolve(specs); }`）⇒ 任何用 `runs.lanes` 的脚本在当前离线沙箱里**必然 0 spawn** | E2（源码直读） | `test/sandbox.mjs`；ADR-015 登记为遗留（#11 取证） |

**这条为什么是模拟器项目的核心教训**：`test/sandbox.mjs` 已经是一个 fake runtime，但它的设计目标是**行为快照等价**（记录 spawn 序列），不是**故障注入**。它对「派活被静默吞掉」这一类没有任何自检——**假绿可以长期存在且无人发现**。所以 pi-workflow-simulator 的 fake runtime 必须内置「未建模能力 ⇒ UNSUPPORTED」而不是「静默降级」（这与地图 Notes 里那条「未建模的运行时能力必须返回 UNSUPPORTED，禁止静默假绿」正好对应，且现在有了事故背书）。

## 3. 行为契约（可断言的不变量草案）

从上面事故反推的、**可机器判定**的不变量。每条都注明它压的是哪条事故。

| ID | 不变量 | 压住 | 断言形态（模拟器视角） |
|---|---|---|---|
| INV-1 | 合流成功 ⇒ 每张票都有可点名的落地提交 | A-1 A-2 | trace 里 `merge(success)` 之后，对每票断言 `rev-list(base..branch) >= 1` 且 `log` 含票号；失败点名票 |
| INV-2 | 判定不得仅由被审方自述构成 | A-2 F-1 | 判定输入必须含外部可核字段（commit 存在性 / 路径交叉），纯文本 VERDICT 不足以进 `passed` |
| INV-3 | 基础设施故障不得消耗业务预算（轮次/重试） | B-1 B-2 | 注入 infra 故障 ⇒ 断言 `roundsUsed` 不变、发生重派；负控：删掉分类 ⇒ 轮次被吃掉 |
| INV-4 | 重试必须携带上文（payload 与 key 同时变化） | C-1 C-2 | `retry` 事件的 `task` 必须包含上轮输出片段；负控：改回 `null` ⇒ 红 |
| INV-5 | 有界环节必须有可执行终止条件（次数/时长/到点必判） | D-2 | 注入「reviewer 反复展开」⇒ 断言在 N 次内产出裁决，否则 VIOLATION |
| INV-6 | 收口分母 = 本轮真跑的单元（跳过项不得计入分母） | D-1 | 构造「部分 lane 已 MERGED」⇒ 断言本波照常收口、后续波不被连带停 |
| INV-7 | 同一 worktree 并发写者 ≤ 1（运行时 fail-fast，非文档） | E-1 A-4 | 两条写者 lane 同 cwd ⇒ 期望 fail-fast；负控：去掉检查 ⇒ 静默双写 |
| INV-8 | 并行单元失败按「直接前驱依赖」传播，不按阶段 | E-3 | 一票假 FAIL ⇒ 断言无关票照常推进、`unmet` 点名直接前驱 |
| INV-9 | 超时/失败必须返回已完成子项的结构化账本 | D-3 | 注入「1 完成 + 1 in-flight 后超时」⇒ 断言返回值含已完成 commit 清单 |
| INV-10 | 只读角色不得携带施工指令；只读任务不得进写者槽 | A-4 | lane 声明只读 ⇒ 无 worker 段、无 `必须 git commit`，收尾树净且 HEAD 不变 |
| INV-11 | 净树必须是证据行（实测输出），不是结论句 | F-3 | 报告必须含 `porcelain`/`HEAD` 实测输出；负控：删掉 ⇒ 校验红 |
| INV-12 | 裁决必须携带进场/收尾锚点，且不可作废后仍进 `passed` | F-1 F-2 | 注入「锚点不一致」⇒ 断言 `stage:"invalid_anchor"`、不进 passed |

## 4. 首批最小复现候选（按「证据强度 × 模拟成本」排序）

排序原则：**先用不需要故障注入的（纯确定性缺陷），再用需要注入的**。前者能在 v0.1 第一天就做出「缺陷版红 / 修复版绿」的双腿。

| 序 | 候选 | 事故源 | 需要的 fake runtime 能力 | 成本 | 为什么排这个位置 |
|---|---|---|---|---|---|
| **R1** | `reviewerTask(t, round && null)`：重试 reviewer 拿不到上文 | C-1（#21） | 只需 `runs` 记录 task 文本 + 一次失败重派 | 极低 | 纯表达式 bug，**零故障注入**；缺陷版/修复版差异是提示词里一句片段；断言 = 「重试 task 含上轮输出片段」 |
| **R2** | `isPass` 收 `VERDICT: PASS` 但 `ticket_delivered:false` ⇒ 计入 passed | A-2（#22） | 让 fake 子代理返回固定文本（无需真实模型） | 极低 | 断言 = `summary.passed` 不含该票、stage 为 `undelivered`；负控改 true 即绿 |
| **R3** | 截断错误被记成业务 FAIL，吃光 `maxReview` | B-1（#20） | 故障注入：`run` 返回 `{ok:false, error:"Upstream response was truncated…"}` | 低 | 断言 = 轮次不被消耗 + 发生重派；对照腿 = `timed out`（已命中，作为正向控制，证明注入通道本身正确） |
| **R4** | 多波收口分母含被跳过 lane ⇒ 本波判 failed、后续波不跑 | D-1（#7/#14） | prep 段返回含 `MERGED <lane>` 标记 + 跳过语义 | 中 | **已有修复版可对照**（wave-gate.js:567）⇒ 天然「缺陷版红/修复版绿」双腿；负控 = 分母退回 `waveLanes` |
| **R5** | 超时后已完成子项无结构化账本 ⇒ 不可续跑 | D-3（#33） | 需要「1 完成 + 1 in-flight 后中止」——fake runtime 必须支持**可控完成顺序 + 中止** | 中高 | 这条是 #4 运行时保真的**试金石**：现有 `test/sandbox.mjs` 完全表达不了（无 timer、无部分完成、无 abort） |
| **R6** | 只读 lane 被派进写者槽 + 同 cwd 双写者 | A-4/E-1（#25） | 需 `cwd` 维度 + 角色维度 + 「写者区间交叠」判定 | 中 | 现有 `test/writer-guard.mjs` 已有区间交叠算法可复用（`open/close` 单调序号）——**把 guard 的判定逻辑搬进模拟器断言**即可 |
| **R7** | 编造评审（假 commit / 假票面 / 假测试文件）能挂上工单 | F-1/F-2（#23） | 需「假产物 + 锚点校验腿」 | 中高 | 复现最强、但**不变量最"人工"**：需要定义「锚点四元组」的机器判据。可作为 v0.2 而不是 v0.1 |

**共同形状**（对 v0.1 规格的直接输入）：R1–R4 全部只需「按 key 返回可控结果 + 记录派活序列」，**现有 `test/sandbox.mjs` 已够**；R5–R7 才需要真正的 fake runtime 升级（完成顺序、中止、故障注入、产物伪造）。这条分界线应该写进 #4 的验收判据里。

**一条反例警告**（来自 G-1）：不要把「模拟器 PASS」做成新的假绿通道。地图 Notes 已定「PASS 只证明场景内不变量，不自动授权真实执行」——G-1 证明这不是洁癖：**同一批人写的 fake runtime 曾经让 6 个源静默 0 spawn 而全绿**。

## 5. 模板迁移噪声（明确排除，不进首批）

这些是「构建期/迁移期」产物，与运行时行为无关，**不应进事故语料**（进了会污染不变量集合，让断言去钉不该钉的东西）：

| 噪声 | 为什么是噪声 | 来源 |
|---|---|---|
| `review-loop` 改名之争（`lane-loop`？） | 纯命名，ADR-014 明写「换不来任何新不变式」 | ADR-014 |
| `@uses` 隐式依赖 / harness 改名即 `ReferenceError` | 构建期符号对账问题，不属编排行为（`#31` 是真实缺口，但属**构建期**） | #31 |
| `dist/*.js` 与母版逐字节 `wf check` | 构建一致性守卫，不是运行时语义 | README / gate-guard |
| `legacy/` 移档 vs `rm`、`sha256` 指纹、G5 三态 | 语料归档卫生 | ADR-017 |
| 旧目录退役 / symlink 之争（ADR-004） | 部署期一次性动作 | ADR-004 |
| `adopt` 收编入口缺失（#32） | 工具链缺口，不产生运行时行为 | #32 |
| `validate` 不收 args（#29） | 派发前校验缺口（但有成本：浪费一轮子代理）——**半噪声**：它不改变编排语义，但会改变「失败发生在第几轮」，可作为**诊断性**场景而非不变量场景 | #29 |
| `hasLine` 严格/宽容之争（#4 → ADR-007） | 是真实行为风险，但属**提示词解析语义**，且已由 `semantics.mjs` 双向不变量钉住；不属六轴（并行/屏障/失败/恢复/合流） | census §2.3、ADR-007 |
| `clip` 4 个字节组、`retryRun` 2 个字节组 | 普查已证**零语义差** | census §2.2/§2.4 |
| 28 脚本的票号/路径硬编码 | 已由 `args` 参数化吸收，属迁移工作 | census §4 |

**半噪声里最值得留意的一条**：#29（`validate` 不收 args）与 G-1 同族——**「派发后才发现参数错」= 用一整轮子代理给一个静态错误买单**。它不是不变量，但它是**成本模型**：模拟器若能在派发前跑一遍载体自带的 normalize/校验，就直接消掉这一类。建议记入 #7（插件边界）而不是 #6（不变量）。

## 6. 不确定处与待验证

| # | 不确定项 | 现状 | 需要谁定 |
|---|---|---|---|
| U-1 | A-4 的真实物理成因 | #23 自评「读错工作区」为**最可能的物理成因**，但明写「宿主侧未定论」。因此 F-1 的复现应断言**锚点不一致会浮出来**，而**不能**断言「它就是读错 cwd」 | 人类裁定（#23 边界已明写「归因是人的事」） |
| U-2 | `ticket_delivered` 这类交付字段的**契约形状**未定 | #22 只给出 `ticket_delivered: true` 或 `commits>=1` 两个候选，且要求「缺字段按未交付（fail-closed）」。模拟器场景需要**一个确定形状**才能断言 | #6（不变量票） |
| U-3 | `runs.lanes` 是否要建模 | 该原语已退役（ADR-009 第 3 条：无插值通道 ⇒ T10/T11/T12 死刑），但 `legacy/upstream/` 里仍有 2 个源用它，沙箱对它欠建模 ⇒ **拿 legacy 源跑模拟必然 0 spawn** | #4 裁定：要么建模，要么对含 `runs.lanes` 的脚本返回 UNSUPPORTED |
| U-4 | 故障注入的边界 | 现有 sandbox 无 timer / 无 abort / 无部分完成。「60 分钟墙钟」在模拟里应该是**虚拟时钟**还是**事件序号**？#33 的时间线（35.0/38.7/16.3 min）说明**真实事故的时间轴是连续量**，但断言需要的是**顺序关系** | #4 |
| U-5 | 「已修复」的判定口径 | 本报告 §2.7 的判定基于 2026-11-09 源码直读。但 `dist/*.js` 是 committed 产物，与母版是否同步取决于 `wf check`（本次未跑，只读纪律） | 施工方在写场景前应跑一次 `node wf.mjs check` |
| U-6 | subagent-workflows 的 33 张票里，#1/#2/#3/#5/#6/#8/#9/#11-#18 为何不在事故集 | 抽读判定：它们是**收敛/迁移/普查/归档**票（拓扑聚类、ADR 定案、目录退役），不含运行时事故。**未逐张精读**，若后续需要更彻底的语料覆盖，应补读 #14/#16 的完整评论 | 本报告自认的覆盖边界 |
| U-7 | 是否还有更早的事故（pi-subagents / pi-lane-workflow 项目） | 本票范围只含 `subagent-workflows`。#8 提到 `pi-lane-workflow` 的 4817 行 `compiler.ts` 头部写着 `Conforms to pi-subagents v0.67.0` 而运行时是 0.82——**那是另一个事故库**（版本漂移型） | 地图可另开票；本报告不越界 |

**一条方法论上的不确定**：本报告的事故全部来自**一个操作者的两轮真实施工**（`a40febef` 8 票 38 子运行 + 10 工作流 17 child）。样本量小、同源，因此「4/8 reviewer 失效」这类比例**不可外推为基率**；但**形态**（截断/超时/编造/假绿灯）是可信的，因为它们各自有独立的机器可核对证据。

## 7. 来源索引

**本地只读语料**（全部在 `/absolute/project/Workspace/gitea/github/AI/AGENT/PI/PLUIN/subagent-workflows`）：

- `README.md` —— 6 载体、三条命令、单写者四件套、args 两层、已知边界
- `docs/DECISIONS.md` —— ADR-001..019+（本报告用到 001/003/007/008/009/012/013/014/015/016/017/018）
- `docs/reports/2026-10-26-census-28-scripts.md` —— 28 脚本三段普查（12 类拓扑、5 种判定组合、`hasLine` 双语义、`INFRA_RE` 两版）
- `docs/INTERFACE.md` —— 二期插件契约（4 条不可违反）
- `AGENTS.md` —— 上游源码位置与硬边界
- `flows/parallel-chains.js:62-63,66,70,219,260,268` —— 缺陷最密集的载体
- `flows/wave-gate.js:84-92,564-567` —— 已修的两处（infra 闸二 / 多波分母）
- `flows/pipeline-lanes.js:27-29,140` —— 只读 lane 缺口
- `lib/delivery.js:23-36` —— `DELIVERY_RULE` vs `SEGMENT_DELIVERY_RULE`（只有终态锚点 vs 逐段锚点）
- `test/sandbox.mjs` —— 现有 fake runtime（`all()` 已修 / `lanes()` 欠建模 / 无 timer / 无 abort）
- `test/writer-guard.mjs`、`test/gate-guard.mjs`、`test/semantics.mjs` —— 既有物理门禁，可直接复用判定算法

**OneDev 工单**（项目 `subagent-workflows`，状态为 2026-11-09 读取时）：

- 事故集：**#19**（reviewer 无终止兜底）、**#20**（INFRA 缺截断）、**#21**（重试丢上文）、**#22**（PASS 语义/零交付）、**#23**（锚点作废）、**#24**（dogfooding 报告 + 3 条评论，含「只交付终态 ⇒ 502 打断丢 19 文件」补记 §7）、**#25**（只读 lane 进写者槽）、**#26**（诊断性三缺）、**#27**（合流绑死 main/同 run）、**#28**（一票一 worktree）、**#30**（缺票级落地断言）、**#33**（外层 timeout 静默截断 + 无续跑账本）
- 背景/机制：**#1**（母版唯一真源）、**#3**（普查）、**#7**（第三方独立验收 → 撞出 G1/G2）、**#14**（载体 5 收敛）、**#18**（A4 金标 2 拍假绿 → 补齐）、**#15**（沙箱 `runs.all` 保真修复的工单评论）
- 半噪声/构建期：**#29**（validate 不收 args）、**#31**（@uses 隐式依赖）、**#32**（adopt 入口）

**关键 run id（可追溯）**：`a40febef-7cf4-44aa-ac52-166274fa89c2`（ai-proxy-sentinel v14 地图 #473，8 票 / 38 子运行 / `parallel-chains`）。#19-#23 全部出自这一批，互为对照（`504-r1` 编造 vs `504-r2` 落锚点；`471-r1` 503 正确分类 vs `440-r2/r3` 截断误分类）。

---

## 8. 给下游三张票的三句话

1. **给 #4（运行时保真）**：现有 `test/sandbox.mjs` 已覆盖「记录派活序列」，但缺**完成顺序 / 中止 / 部分完成 / 故障注入**四项；且它对「未建模能力」是**静默降级**（`runs.lanes` 至今 0 spawn）——G-1 就是这条的直接代价。R1–R4 不需要这些能力，R5–R7 全部需要。
2. **给 #6（不变量）**：INV-1/2/3/4/6 是**纯确定性**、可零成本断言的（R1–R4）；INV-5/9/12 需要故障注入；INV-7 可直接复用 `writer-guard` 的区间交叠算法。
3. **给 #7（插件边界）**：`#29` + `reportPath` 恒空 + `context.md` 命名冲突三条说明「载体知道的事没告诉宿主」是一整类成本，不是三个小 bug；模拟器的报告契约应把这三点作为**输出形状的最低要求**。
