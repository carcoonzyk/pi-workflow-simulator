# workflow-verdict-routing — carrier sources

本目录是 R14 / R15 事故语料的固化载体（scenario pack + 单场景 + teeth 见证），把
`scenarios/r14-wayfinder-loop` 与 `scenarios/r15-delivery` 的全部腿迁成
JSON v2 契约（contract #38/#42/#43/#45）。旧 TS 模块**原样保留**，删除属 C5。

## 载体

| 文档 | 载体 | case 数 | 目标脚本 | 作者时刻锚 |
| --- | --- | --- | --- | --- |
| `wayfinder-a552.pack.json` | wayfinder-a552 | 12 | Aether `.pi/workflows/wayfinder-loop.js` | `6dd0d016…`（re-anchor） |
| `wayfinder-a554.scenario.json` | wayfinder-a554 | 1（单场景） | 同上 | `6dd0d016…`（re-anchor） |
| `wayfinder-a554-r3-converge.scenario.json` | wayfinder-a554-r3-converge | 1（单场景） | 同上 | `7cde1786…`（= pinned） |
| `wayfinder-a554-verify.scenario.json` | wayfinder-a554-verify | 1（单场景） | 同上 | `7cde1786…`（= pinned） |
| `wayfinder-a555.scenario.json` | wayfinder-a555 | 1（单场景） | 同上 | `7cde1786…`（= pinned） |
| `wayfinder-a561.scenario.json` | wayfinder-a561 | 1（单场景） | 同上 | `7cde1786…`（= pinned） |
| `wayfinder-a562.scenario.json` | wayfinder-a562 | 1（单场景） | 同上 | `7cde1786…`（= pinned） |
| `wayfinder-a559.scenario.json` | wayfinder-a559 | 1（单场景） | 同上 | `7cde1786…`（= pinned，#76） |
| `wayfinder-a563.scenario.json` | wayfinder-a563 | 1（单场景） | 同上 | `7cde1786…`（= pinned，#76） |
| `delivery.pack.json` | delivery | 16（13 C1 + 2 late #75 + 1 report-missing #74） | LivingMemory `.pi/workflows/lm-delivery-loop.js` | `6d1af38f…`（re-anchor）/ late 腿：`8baa5bdf…`（re-anchor）/ `be697301…`（pinned） |

`cases.minItems = 2` 不允许单 case pack，且 a554 系与 a555/a561/a562 的 `args`（runTag /
lane / cwd / evidenceRoot / reviewRounds）互不相同，因此按 contract #43 §1「每 carrier 一份
target/args/context」各自成为**独立单场景载体文档**：一个载体一条腿，共享字段不与其它 case 混用。

family `workflow-verdict-routing` 只描述失效机制（判据路由 / 派生路径 / 屏障形状 /
熔断身份，即 pi-workflow-simulator#30–#34）；carrier 描述逻辑目标载体 + 派发 args 族。

## 目标锚与作者时刻摘要（re-anchor 决策）

25 条腿（12 条既有 R14 + 13 条 R15）的**作者时刻锚**与**现行钉住锚**不同；7 条腿直接以现行字节为作者时刻锚、
不涉及 re-anchor：5 条 a5xx 腿（#71 冻结：a554-r3-converge / a554-verify / a555 / a561 / a562）与 #76 从
`main` `17b8cd0` 补迁的 2 条 late R14 腿（a559 / a563）。此外 #75 从 main 补迁的 2 条 late 腿
**并不共享同一个作者锚**（轮 0 评审 B1 纠正过初版的一刀切）：

- `declared-zero-blockers-keeps-pass` 由 `a0dd87d` 新增，该 commit 的 `definition.ts:21` 仍钉
  `8baa5bdf…`；钉住值到 `db168ba` 才改成 `be697301…` ⇒ **它是 re-anchor 腿**，按 #69 记在载体的
  `source.note` 里，作者人口因此是 **25 + 1 = 26**（`RE_ANCHORED_LEGS` 25 是 C1 人口，全量总数是
  `RE_ANCHORED_LEGS_TOTAL` 26）。
- `declared-blockers-still-repair` 由 `db168ba` 新增，该 commit 已钉 `be697301…` ⇒ authored-at-pinned，
  不算 re-anchor。

两条腿的作者锚以**逐腿冻结摘要**落在 `test/scenario/r14-r15-pack.ts` 的 `LATE_SPECS`（带
`main <sha>:…/definition.ts:21` 证据指针），`authoredAt` 标签由摘要**派生**而不是手写；守卫是
`test/scenario/r14-r15-late-leg-anchors.test.ts`。载体级 `provenance/delivery.json` 仍只描述
C1 的 13 条腿（`6d1af38f…`），因为它的 `authoring` 块是**每 carrier 单锚**；把逐腿锚加进它会改
test-owned provenance 契约，属另开票范围。按 contract #44 §Q5「任何
re-anchor 都另开明确证据决策，不做自动 codemod」与 #69 裁决（评论 9688「分级保全」）：

- **作者时刻摘要是一等机器可读字段**，落在 `provenance/<carrier>.json`：`authoring.sha256`
  （作者时刻）、`target.sha256`（现行钉住）、`authoring.recordedBy`
  （`frozen-fixture` / `ts-module` / `pinned`）、`authoring.recoverable`、
  `authoring.evidence`、`decision{issue,comment}`。守卫从该元数据读取，而不是抓散文。
- 为什么不写进载体文档本体：`schemas/v2/scenario.base.schema.json` 对 `meta` / `source` /
  信封都是 `unevaluatedProperties: false`，新增字段属于 schema 契约变更，而 `schemas/**`
  与 `src/**` 不在本 lane 文件域内（C1-BRIEF §6）。因此元数据以**同目录兄弟文档**随包发布。
- `source.note` 仍同时写全部锚（C1 的 `6d1af38f…→be697301…` 与 late 腿的 `8baa5bdf…→be697301…` 及其
  新增 commit）——那是同一事实的**第二处独立陈述**，散文与元数据/逐腿冻结表互相校验。
- 现行 catalog 目标字节仍是 `7cde1786…`（Aether）/ `be697301…`（LivingMemory），按 contract
  #42 §1 由磁盘实际字节算得；**没有**把发布 catalog 改回旧字节。

### #69 两条证据链

- **链 A（作者时刻差分，12 条既有 R14 腿 + 5 条新腿）**：作者时刻字节 `6dd0d016…` 冻在
  `test/scenario/fixtures/aether-wayfinder-loop.authoring-6dd0d016.js`（test-only，`files`
  只发 `scenarios/catalog`，故不进发布包），摘要钉在测试里；JSON 侧把载体文档改写成 draft
  （只换 target 绑定）后跑同一轨迹，逐腿比较 execution.outcome / calls（key@occurrence +
  params）/ verdict / failedChecks 四轴。见 `test/scenario/r14-r15-pack-authoring.test.ts`。
- **链 B（现行字节重放，全部 30 腿）**：发布 catalog 钉现行字节，全部腿的 TS↔JSON 四轴差分
  继续存在且绿，见 `test/scenario/r14-r15-pack-migration.test.ts`。
- **R15 只有链 B**：`6d1af38f…` 不可恢复（`.pi/workflows` 未入 Git、全盘无副本），故证据措辞
  只能是「现行字节重放等价」，不得冒充「作者时刻字节等价」；`provenance/delivery.json`
  的 `recoverable:false` 即这条事实的机器可读形式。

## teeth 与见证

每个 case 的 `teeth.controls[0]` 指向 **`witnesses/` 下的已发布见证场景**：

- 见证是单场景文档（`witnesses/<carrier>-mut-<case>.scenario.json`），走 catalog profile，
  与目标脚本、共享 args 绑定，`expect.verdict = VIOLATION`；
- 引用形如 `workflow-verdict-routing/wayfinder-a552-mut-clean-pass`，**由产品自身的
  locator（scenarios/catalog ∪ scenarios/candidates）解析**，因此 checkTeeth 能真的重跑；
- 每个见证自身的 `teeth.controls[0]` 是自指（指向自己），声明「重跑我必然红在这些断言」——
  与产品 promotion 夹具的见证形状同构；
- **34 条**迁移腿 rerun 回执（30 条 C1 迁移腿 + 2 条 late R15 腿（#75） + 2 条 late R14 腿（#76））提交在 `teeth/<carrier>--<case>.json`
  （reference / caseName / witnessPath / witnessSha256 / verdict / failedChecks /
  declaredFailedChecks / decisionRef），随包发布；
- 另有 **2 条** `report-missing` 回执（`wayfinder-a552--report-missing` #66、
  `delivery--report-missing` #74；`teeth/` 目录共 **36** 条）：它们不在迁移 census
  里（不是迁移腿），由 `report-missing-carrier.test.ts` 逐载体重跑核对，见下节；
- `test/scenario/r14-r15-pack-teeth.test.ts` 用真实 `checkTeeth` 重跑全部 **34** 条（其 census 名单是
  `r14-r15-pack.ts` 的 `ALL_LEGS` = 30 条 C1 腿 + 2 条 late R15 腿 + 2 条 late R14 腿），逐条核对
  「实测失败集合 == 声明集合」，并核对每条回执与其自身 rerun 逐项一致（回执过期即红）。

其中两条**迁移腿**是**行为级缺陷复现**（`kind = defect-reproduction`）：`wayfinder-a552` 的
stall-identity（重复机制被判 PASS）与 `delivery` 的 capped（封顶轮被判 PASS）；
其余 32 条迁移腿是断言变异（`kind = mutation`，精确红在被变异的那条检查）。两条
`report-missing` 腿同为 `defect-reproduction`（缺报告被降级成「判词解析失败」），见下节。

### `report-missing` 腿：每 carrier 一条（#30 第三条关单条件；a552 #66 / delivery #74）

`report-missing` **不属于 R14 迁移腿**，也**没有 TS 对应物**：R14/R15 的 TypeScript 模块与其差分
已在 C5（pi-workflow-simulator#68）删除，因此它的「缺陷/修复差分」是 JSON 契约内、同一轨迹的两半。
pi-workflow-simulator#30 的不变量是**每条 carrier 的拒绝分支都要被执行**：两个已发布 target 各带一个
`reportMissing()`，所以这条腿按 carrier 各有一条（#66 只做了 a552，C7 轮 1 N1 指出第二条
carrier 的同名判据改坏也不会红，即 #74）。

| carrier | case（检查数） | 见证 | 回执 | 现行 target 实测 |
| --- | --- | --- | --- | --- |
| `wayfinder-a552` | `report-missing`（9，#66） | `witnesses/wayfinder-a552-mut-report-missing.scenario.json` | `teeth/wayfinder-a552--report-missing.json` | case `PASS`；见证 `VIOLATION`，精确红在 `missing-report-is-treated-as-an-unparsed-verdict/{status,rejection}` |
| `delivery` | `report-missing`（10，#74） | `witnesses/delivery-mut-report-missing.scenario.json` | `teeth/delivery--report-missing.json` | case `PASS`；见证 `VIOLATION`，精确红在 `missing-report-is-treated-as-an-unparsed-verdict/{status,rejection}` |

- 主张：case 断言「缺报告是**独立拒绝原因**」（`REPORT_MISSING` / `report-missing`，且
  `rejection != verdict-unparsed`）；见证是**同一份 `results`、同一个 target**，只把判据换成
  「缺报告只是判词解析失败」（`REVIEW_UNPARSED` / `verdict-unparsed`），因此必须红——差分只在
  判据，不在轨迹。
- 轨迹（两 carrier 同形）：reviewer 被绑定在 `…/reports/review-round-0.md`，但它的回执
  `outputReference` 指向 `…/reports/review-round-1.md`；lane 停在
  `REPORT_MISSING`/`report-missing`、`verdict: "UNKNOWN"`、`rounds: 0`，后续零派发。
  livingmemory 腿的路径是 `/mnt/tmp/evidence/r15/A0/reports/…`（该 carrier 自己的 `args`），
  a552 腿是 `/mnt/tmp/tmp/a552/A0/reports/…`。
- 零下游：case 用 `launch.sequence@1` 把派发**精确钉成** work→review 两条（任何第三条都红），
  再加 `launch.count@1`（`keyPrefix: "fix"`）== 0；livingmemory 腿另加同一谓词（`keyPrefix:
  "integrate"`）== 0。
  该 carrier 的循环今天**没有** integrate 阶段，所以那条零是「未来加了合流阶段也不得在拒绝后开跑」的
  地雷，不是现行行为的证据；**穷尽性**由 sequence 钉保。
- 回执由真实 rerun 写入（reference / caseName / witnessSha256 / verdict / 实测失败集 / 声明失败集），
  `decisionRef` 分别指向 #66 / #74。
- 守卫：`test/scenario/report-missing-carrier.test.ts`（11 test = 2 carrier × 5 claim + 1 表普查）按
  `test/scenario/report-missing-legs.ts` 的 census 表逐 carrier 重跑 case 与见证、核对回执、核对
  catalog index 可达；最后一条**按树遍历**已发布文档，要求「发布 `report-missing` case 的 carrier
  集合 == census 表」，因此第三个 carrier 再出现同名判据无 case 会具名变红（#74 的缺陷类）。
  **不是** `test/scenario/r14-r15-pack-teeth.test.ts` —— 后者按迁移表只跑 34 条 R14/R15 腿，塞进这条腿会让
  「34 条迁移腿」这个事实失真；`r14-r15-pack-contract.test.ts` 则按
  `ALL_LEGS ∪ REPORT_MISSING_LEGS` 与每份 pack 的已发布 case 集合**双向对账**。
- 这条腿只在 launch 边界保真时才可达：
  `src/kernel/launch-bridge.ts` `toKernelResult()` 曾把 `artifactPaths` 写死 `[]` 并丢弃
  `outputReference`，使两个 carrier 的 `REPORT_MISSING` 分支成为死代码。修复记录见
  `docs/evidence/C/projection-fidelity.md`。

### `delivery` 的两条 late R15 腿（pi-workflow-simulator#75）

`main` 在 feature 分支基点之后又长了 3 条 r15 腿（`a0dd87d`、`db168ba`）。其中
`n-item-is-not-a-finding` 的行为已被 catalog 的 `p2-item-is-not-a-finding` 覆盖；另外两条
**没有任何 catalog case**，直接 merge main 会把它们静默丢掉（#75 的现象）：

| 文档 | 轨迹 | 现行 target 实测 |
| --- | --- | --- |
| case `declared-zero-blockers-keeps-pass` | `VERDICT: PASS` + 行首 `BLOCKERS: 0` + 仅 `P2-1`/`N1` 观察项 | `PASS`、`rounds 0`、只派 work→review |
| `witnesses/delivery-mut-declared-zero-blockers.scenario.json`（同 target/args/results） | 缺陷版：忽略锚定的零计数，把观察项当缺陷、把 PASS 推进修复轮 | `VIOLATION`，精确红在 `an-anchored-zero-count-keeps-the-pass` 与 `.../no-repair-round` |
| case `declared-blockers-still-repair` | `VERDICT: FAIL` + `blockers_count: 1` + 阻断项写成 `P1 [slug]`（无 `B` 前缀） | `PASS`、`rounds 1`、派 work→review→fix→review（只记 countMismatch，不硬停 INCOHERENT） |
| `witnesses/delivery-mut-declared-blockers-still-repair.scenario.json` | 缺陷版：计数不一致直接硬停 INCOHERENT、零修复轮 | `VIOLATION`，精确红在 `the-lane-ends-pass-after-the-repair`、`.../rounds`、`no-repair-round-is-ever-dispatched` |

- 作者字节：`scenarios/r15-delivery/{declared-zero-blockers-keeps-pass,
declared-blockers-still-repair}.ts`（main 上的 authored 字节）；该 TS 树已由 #68 退役，**只读、不回写**。
  零计数腿加于 `a0dd87d`（`git diff a0dd87d db168ba -- 该文件` 为空，字节一直未动），另一条加于 `db168ba`。
- 作者锚（轮 0 评审 B1 纠正）：零计数腿 `8baa5bdf…`（re-anchor，总人口 26），另一条 `be697301…`（pinned）；
  逐腿冻结摘要与守卫见上节与 `test/scenario/r14-r15-late-leg-anchors.test.ts`。
- 回执 `teeth/delivery--<case>.json` 由真实 rerun 生成，`decisionRef` 指向
  `pi-workflow-simulator#75`（迁移票；与 `report-missing` 用 #66 同形）。
- 守卫：`test/scenario/late-legs.test.ts`（6 test：公开断言 / 两条腿的真实行为 /
  见证的缺陷主张 / 回执是真实 rerun / catalog index 可达）。删掉任一条 case 会以
  「must publish the late leg …」具名变红——tree-walking 的 corpus replay 无法发现「腿被删掉」。
- census：`r14-r15-pack.ts` 的 `ALL_LEGS` = 30 条 C1 腿 + 这 2 条 late R15 腿 + 2 条 late R14 腿（#76），
  teeth 与 contract 测试的「每 case 一条见证/回执、每 case 可达」断言按 34 条运行；`r14-r15-pack-contract.test.ts` 另有
  「census 名单 == pack 发布的 case 集合」的双向对账，`catalog-corpus-replay.test.ts` 自动重放新 case。
- 作者锚 census：`test/scenario/r14-r15-late-leg-anchors.test.ts`（6 test）断言逐腿冻结摘要、
  `authoredAt` 由摘要派生、re-anchor 必须写进载体 note（含 commit 与 #69）、人口 25+1=26 与精确成员集。

### `wayfinder-a559` / `wayfinder-a563`：两条 late R14 腿（pi-workflow-simulator#76）

硬切换（#68）删除了 `scenarios/r14-wayfinder-loop`，但 `main` `17b8cd0`（2026-11-12）在 C0 冻结的五条腿
（#71）之外又新增了两条 r14 腿；它们同属「无任何 catalog 对应物」的静默丢失类（与 #75 同形）。

| 文档 | 载体 | 回执 | 作者锚 |
| --- | --- | --- | --- |
| `wayfinder-a559.scenario.json` | 注销用户批量观测清理（Aether#559：四条门禁 + 一次性确认令牌 + 观测/财务域边界 + 复用统一任务底座） | `teeth/wayfinder-a559--wayfinder-a559.json` | `7cde1786…`（= pinned） |
| `wayfinder-a563.scenario.json` | pg_repack 受控演练 + 物理回收 Runbook（Aether#563：安全不变量 + A/B 量度 + 失败注入三例 + Runbook 要件） | `teeth/wayfinder-a563--wayfinder-a563.json` | `7cde1786…`（= pinned） |

- 作者字节：`17b8cd0:scenarios/r14-wayfinder-loop/{a559-clean-pass,a563-clean-pass}.ts`（只读、不回写）。
  两腿都由 `17b8cd0` 新增（`git log --diff-filter=A`），该 commit 的 `r14/definition.ts:26` 已钉
  `7cde1786…`（= 现行 target 字节），且 `git diff 17b8cd0 72ef780~1 -- <leg>.ts` 为空 ⇒ **authored-at-pinned**，
  不需要 re-anchor 记录（`authoring.sha256 === target.sha256`、`recordedBy: "pinned"`、`recoverable: true`）。
  两腿在 `72ef780` 随 #76 一起离开 `main`，因此证据指针写**新增 commit** 而不是分支 tip。
- args / results 逐字来自 TS 腿的 `ARGS` 与 results 表；checks 与 TS 断言一一对应
  （`lane-ends-pass` 拆成 status 与 `.../rounds` 两条，其余同名）；冻结表在
  `test/scenario/late-r14-legs.ts`，映射见 `docs/evidence/C/r14-r15-migration.md` §8.2。
- 见证各一条断言变异（brief 的 `contains` 多加一个 dispatcher 任务书不可能携带的 matcher），
  对现行 target 实测 `VIOLATION` 且**精确红在被变异的那一条检查**；回执由真实 rerun 写入，
  `decisionRef = pi-workflow-simulator#76`。
- 守卫：`test/scenario/late-r14-legs.test.ts`（5 test：冻结 args/results/断言映射与 provenance 锚 /
  真实行为 / 见证主张与精确红 / 回执是真实 rerun / catalog index 可达）。删掉任一载体或 census 行会
  以「must be a published carrier …」或「the migration census must carry …」具名变红。
- census：两条腿登记在 `test/scenario/r14-r15-pack.ts` 的 `SPECS`，因此 teeth（34 条控制重跑）、
  contract（每 carrier 一份 provenance、每 case 一条见证）与 corpus replay 自动覆盖它们。

## 其它守卫

- 迁移表的目录对账：两个 carrier 目录的 `*.ts`（除共享 `definition.ts`）必须与迁移表逐文件
  一致，新增腿漏迁会让 check 红（`test/scenario/r14-r15-pack-migration.test.ts`）；
- 断言移除：从已发布 case 删一条检查后文档仍可编译，只有 census 会红并点名；
- 选择器闭合：case 不得覆盖 target/args/context；单场景禁 `--case`；pack 必须选 case；
- 来源覆盖：family 目录下每一份载体文档必须被**恰好一份** provenance 元数据描述，孤儿与缺失
  双向点名（`test/scenario/r14-r15-pack-contract.test.ts`）。

## reviewRef

`reviewRef` 指向**稳定的证据决策**，不是自证（contract #38 §5）：

- re-anchor 载体（a552 / a554 / delivery 及其 25 条见证）→
  pi-workflow-simulator#69 评论 9688（分级保全裁决）；
- #71 冻结的五条新载体及其 5 条见证 → pi-workflow-simulator#71 评论 9694（冻结与验收口径）；
- #76 补迁的两条 late R14 腿（a559 / a563）与上面 5 条同属 authored-at-pinned 类，故 `provenance/aether-wayfinder-{a559,a563}.json`
  的 `decision` 沿用该 family 的 authored-input 决策 #71 评论 9694；它们的**迁移来源**（main `17b8cd0`）写在
  `authoring.evidence` 与载体 `source.note` 里，迁移票是 pi-workflow-simulator#76。

本批字节的 fresh-review 通过记录在 pi-workflow-simulator#64 的评论上（评审后分配评论 id）；
两条 late R15 腿（#75）的判定记录在 pi-workflow-simulator#75 上；两条 late R14 腿（#76）的判定记录在
pi-workflow-simulator#76 上。评审通过后如需再更新指针，必须同时重算 `catalog.index.json` 与 34 份回执的
`witnessSha256`。
