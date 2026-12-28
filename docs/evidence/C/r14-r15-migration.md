# 施工 C / C1b：R14–R15 全腿 Pack 迁移与双证据链（pi-workflow-simulator#64）

- Lane：`/mnt/tmp/lanes/pws-C1b`，分支 `lane/pws-C1b`，单写者；基线 `6c98ca2` + C0 的 R14 provenance commit（#71）。
- 权威：`#64` 正文与全部评论、`#69` 评论 9688（Q1=2 分级保全）、`#38` 评论 9655（包根相对资产）、`#71` 评论 9694（C0 收口与 C1 硬边界）、地图 `#37`。
- 载体目录：`scenarios/catalog/workflow-verdict-routing/`（family `workflow-verdict-routing` = #30–#34 失效机制）。
- 旧 TS 模块 `scenarios/r14-wayfinder-loop/**`、`scenarios/r15-delivery/**` **未删除、未修改**（删除属 C5）。

## 1. 30 条腿 → 8 个载体

| 文档 | 载体 | case | 目标脚本 | 作者时刻锚 |
| --- | --- | --- | --- | --- |
| `wayfinder-a552.pack.json` | wayfinder-a552 | 11 | Aether `wayfinder-loop.js` | `6dd0d016…` → `7cde1786…` |
| `wayfinder-a554.scenario.json` | wayfinder-a554 | 1（单场景） | 同上 | `6dd0d016…` → `7cde1786…` |
| `wayfinder-a554-r3-converge.scenario.json` | wayfinder-a554-r3-converge | 1 | 同上 | `7cde1786…`（= pinned） |
| `wayfinder-a554-verify.scenario.json` | wayfinder-a554-verify | 1 | 同上 | `7cde1786…`（= pinned） |
| `wayfinder-a555.scenario.json` | wayfinder-a555 | 1 | 同上 | `7cde1786…`（= pinned） |
| `wayfinder-a561.scenario.json` | wayfinder-a561 | 1 | 同上 | `7cde1786…`（= pinned） |
| `wayfinder-a562.scenario.json` | wayfinder-a562 | 1 | 同上 | `7cde1786…`（= pinned） |
| `delivery.pack.json` | delivery | 13（+2 条 late 腿见 §7，#75） | LivingMemory `lm-delivery-loop.js` | `6d1af38f…` → `be697301…` |

- **17 条 R14 腿共享同一 Aether 目标**，其中 12 条既有腿的作者时刻摘要与 pinned 不同；5 条 `a5xx` 腿
  （#71 冻结）直接以 pinned 字节为作者时刻锚，不涉及 re-anchor。**13 条 R15 腿**的作者时刻字节不可恢复。
- 五条新腿的 `args` 互不相同（runTag / lane / cwd / evidenceRoot / reviewRounds），按 contract #43 §1
  「每 carrier 一份 target/args/context」各自成为单场景载体文档（`cases.minItems=2` 也不允许单 case pack）。
- 迁移表 `test/scenario/r14-r15-pack.ts` 与两个 carrier 目录逐文件对账（`definition.ts` 是共享模块，不计腿）。

## 2. #69 两条证据链

### 链 A：作者时刻差分（12 条既有 R14 腿 + 5 条 `a5xx` 腿）

- 作者时刻字节 `6dd0d01633420b1665cdce75c1950b71020749989d9dff3b492cb87e1382699a` 冻在
  `test/scenario/fixtures/aether-wayfinder-loop.authoring-6dd0d016.js`（**test-only**：`package.json` 的
  `files` 只发 `scenarios/catalog`，实测 `npm pack` 负清单 0 命中）。
- TS 侧：`runTsLeg(..., { target: authoringBinding(leg).target })`，即把旧模块的 target 重新绑定到冻结字节。
- JSON 侧：把**已发布载体文档**写成 draft 副本（只替换 `target` 绑定），走产品自身的 compile/run 管线。
- 四轴逐腿比较：`execution.outcome` / `calls(key@occurrence + params)` / `verdict` / `failedChecks`，并显式断言
  两侧失败集为空。实测 **17/17 腿全等**（证据：`target-r1-01` 与全量 gate 日志里的 17 个
  `✔ authoring replay …` subtest）。
- 摘要钉死：测试内 `AUTHORING_FIXTURE_SHA256` 常量与冻结字节实算值比较；换掉字节即红。

### 链 B：现行字节重放（全部 30 腿）

- 发布 catalog 继续钉现行字节：Aether `7cde1786…`、LivingMemory `be697301…`（contract #42 §1：摘要取自磁盘实际字节）。
- `test/scenario/r14-r15-pack-migration.test.ts` 对 30 条腿各跑两次（TS 腿 vs JSON case），比较同四轴；
  实测 30/30 全等、两侧失败集为空。
- **R15 只有链 B**：`provenance/delivery.json` 记录 `recoverable:false`；测试断言
  「不存在任何 fixture 冒充 6d1af38f 字节」，且证据措辞只能是「现行字节重放等价」。

## 3. 作者时刻摘要是一等机器可读字段

`provenance/<carrier>.json`（8 份，随包发布）：

```json
{
  "provenanceVersion": 1,
  "carrier": "wayfinder-a552",
  "documents": ["scenarios/catalog/workflow-verdict-routing/wayfinder-a552.pack.json"],
  "target": { "path": "…/targets/wayfinder-loop.js", "sha256": "7cde1786…" },
  "authoring": { "sha256": "6dd0d016…", "recordedBy": "frozen-fixture", "recoverable": true,
                 "evidence": "Aether 9a91732:.pi/workflows/wayfinder-loop.js",
                 "fixture": "test/scenario/fixtures/aether-wayfinder-loop.authoring-6dd0d016.js" },
  "decision": { "issue": "pi-workflow-simulator#69", "comment": 9688 }
}
```

- 守卫从**元数据**读作者时刻摘要（不再抓散文），并交叉核对：表期望 `authoredAt`、冻结字节实算摘要
  / 旧 TS 模块摘要 / pinned 摘要、载体 `target.sha256`、磁盘字节实算摘要，五处必须一致。
- `source.note` 仍同时写全部锚（C1 的 `6d1af38f…→be697301…`，以及 #75 补迁的两条 late 腿：零计数腿
  `8baa5bdf…→be697301…`、修复腿 authored-at-pinned；后者不在元数据里，见 §7.1），是同一事实的**第二处独立陈述**；两者互相校验。
- 为什么是兄弟文档而非载体字段：`schemas/v2/scenario.base.schema.json` 的 `meta` / `source` / 信封都是
  `unevaluatedProperties: false`，新增字段属 schema 契约变更，而 `schemas/**`、`src/**` 不在本 lane 文件域
  （C1-BRIEF §6）。若宿主希望字段进入载体本体，需要把 `schemas/**` 纳入域并重算 30 份回执。
- `reviewRef` 指向稳定证据决策：re-anchor 载体与 25 条见证 → `#69` 评论 9688；#71 冻结的 5 条新载体与
  5 条见证 → `#71` 评论 9694。守卫断言 `reviewRef` 与 provenance `decision` 逐字段相等。

## 4. 三处既有红 → 绿，且不是靠放松

| 原红 | 旧实现为什么红 | 改了什么 | 变异证据 |
| --- | --- | --- | --- |
| `a carrier may not re-anchor its target without recording the decision`（`13 !== 25`） | 守卫把 `definition.target.sha256` 当作者时刻摘要；C0 把 R14 共享 `definition.ts` 锚改成 `7cde1786` 后，12 条既有 R14 腿不再计入 re-anchored | 作者时刻摘要改为从 provenance 元数据读，并交叉核对表期望与真实字节；断言 `reAnchored == 25` 且集合逐条相等 | `mutate-r1-01/02/03`：改坏一位 / 删字段 / 删 note 摘要，均精确红并点名载体 |
| `every carrier pins the frozen catalog asset that holds the TS leg's bytes`（note 首摘要 `6dd0d016` vs TS `7cde1786`） | 守卫假设「note 首摘要 == TS 模块摘要」，而 TS 模块已随 C0 前进 | note 首摘要改为与 provenance 作者时刻摘要比较；末摘要仍 == pinned == 磁盘字节；note 不再被要求迎合当前 TS 摘要 | `mutate-r1-03`（删 note 摘要精确红）、`mutate-r1-07`（翻一个字节 ⇒ pinned 摘要与字节不符精确红） |
| `the migration table mirrors the committed legs file for file`（5 条新腿缺迁移行） | 表里没有 5 条新腿的行 | 表补 5 行 + 5 份载体文档 + cases/checks/teeth，逐文件对账转绿 | `mutate-r1-05`：删一行 ⇒ `a committed leg has no migration row: ["r14-wayfinder-loop/a561-clean-pass.ts"]` |

## 5. teeth：30 条控制全部真实重跑

- 30 条 case 各有一条 `teeth.controls[0]`，指向 `witnesses/` 下**已发布 catalog 单场景见证**；
  control 的引用由产品 locator（catalog ∪ candidates）解析，`checkTeeth` 会真的重跑。
- 30 份回执 `teeth/<carrier>--<case>.json` 由**真实 rerun** 生成：verdict 全 `VIOLATION`，
  `declaredFailedChecks == failedChecks == 实测集合`，`witnessSha256` 取自见证当前字节。
- 2 条行为级缺陷复现（`defect-reproduction`）：a552 的 stall-identity（重复机制被判 PASS）、
  delivery 的 capped（封顶轮被判 PASS）；其余 28 条是断言变异（`mutation`）。
- 变异证据 `mutate-r1-06`：把一个见证的变异 matcher 删掉（见证不再违规）⇒ `teeth-mismatch`
  （`failed [], but the control declares […]`）+ 回执 verdict 不符，两条断言同时精确红。

## 6. 复核命令

```bash
npm run gate                 # 906 tests / 906 pass / 0 fail / 0 skipped / 0 todo
npm run catalog:check        # 100 rows over 69 documents
npm run catalog:index        # 重建（改动载体/回执后必须先跑）
npm pack --dry-run --json    # 531 entries；负清单 0 命中
```

宿主证据树：`S2/C1b/evidence/**`（每条命令一份五件套：cmd / stdout-stderr / rc / t0 / t1）。

## 7. 两条 late R15 腿：从 main `db168ba` 补迁移（pi-workflow-simulator#75）

### 7.1 为什么需要补迁

硬切换（#68）删除了 `scenarios/r15-delivery` 的 TS 树，但 `main` 在 feature 分支基点之后
又长了 3 条 r15 腿（`a0dd87d`、`db168ba`）。其中 `n-item-is-not-a-finding` 的行为已被 catalog 的
`p2-item-is-not-a-finding` 覆盖；另两条**没有任何 catalog case**，直接 merge main 会把它们静默丢掉，
且它们的判据没有任何机器守卫——正是「静默丢失场景」。

- TS 源（只读、不回写）：`scenarios/r15-delivery/{declared-zero-blockers-keeps-pass,
declared-blockers-still-repair}.ts`。**两条腿的作者锚不同**（轮 0 评审 B1 纠正了初版的一刀切）：
  `git log --diff-filter=A` 分别指向 `a0dd87d`（新增零计数腿）与 `db168ba`（新增修复腿）；
  `a0dd87d:…/definition.ts:21` 仍钉 `8baa5bdf50b71aaf78419f7d0193b8443005c9bda39b1250bb087b3b148fb3db`，
  `db168ba:…/definition.ts:21` 才是 `be697301…`；`git diff a0dd87d db168ba -- …declared-zero-blockers-keeps-pass.ts` 为空（字节未动）。
- 因此：零计数腿是 **re-anchor 腿**（`8baa5bdf… → be697301…`，按 #69 记在载体 `source.note`），
  修复腿是 **authored-at-pinned**（`db168ba` 已钉 `be697301…`）。作者人口：`RE_ANCHORED_LEGS`（C1）**25**
  + `LATE_RE_ANCHORED_LEGS` **1** = `RE_ANCHORED_LEGS_TOTAL` **26**。
- 逐腿锚以**冻结摘要 + 证据指针**落在 `test/scenario/r14-r15-pack.ts` 的 `LATE_SPECS`，`authoredAt`
  由摘要派生（不再手写）；守卫 `test/scenario/r14-r15-late-leg-anchors.test.ts` 断言摘要、派生标签、
  载体 note 中的 digest/commit/#69 引用与 25+1=26 人口。`provenance/delivery.json` **不变**：
  它的 `authoring` 块是每 carrier 单锚（C1 那 13 条腿的 `6d1af38f…`），把逐腿锚加进去是 provenance
  契约变更，应另开票；作者字节不可恢复（`.pi/workflows` 未入 Git），所以证据口径是「现行字节重放等价」。

### 7.2 TS 断言 → JSON check 映射（逐条）

| TS 腿 | TS 断言（`defineScenario.checks`） | JSON case | JSON check / predicate |
| --- | --- | --- | --- |
| `declared-zero-blockers-keeps-pass` | （`leg()` 的隐式轨迹，无 TS 名） | 同名 case | `exactly-work-then-review` / `launch.sequence@1`（work@1 → review@1） |
| 同上 | `an-anchored-zero-count-keeps-the-pass`（`statusOf(context) === "PASS"` 且 `report.ok === true`） | 同上 | `an-anchored-zero-count-keeps-the-pass` / `result.field@1` `/results/0/status == PASS`；`.../rounds` `/results/0/rounds == 0`；`.../no-repair-round` / `launch.count@1` `keyPrefix fix == 0` |
| `declared-blockers-still-repair` | `a-declared-but-unparsed-blocker-is-still-repairable`（`assert.deepEqual` 调用序列 `[work0, review0, fix1, review1]`） | 同名 case | `a-declared-but-unparsed-blocker-is-still-repairable` / `launch.sequence@1`（同一 4 键序列） |
| 同上 | `the-lane-ends-pass-after-the-repair`（`statusOf(context) === "PASS"`） | 同上 | `the-lane-ends-pass-after-the-repair` / `result.field@1` `/results/0/status == PASS`；`.../rounds` `/results/0/rounds == 1` |

- `report.ok === true` 这条 TS 断言在 JSON 侧**未**单列一条 check：现行 target `targets/lm-delivery-loop.js:627`
  是 `r.ok = r.status === STATUS.PASS`、`:633` 是 `ok: allOk`，单 lane 场景下 `/ok` 与
  `/results/0/status` 同源同值，再写一条只是同一事实的第二处陈述。此处如实记录差异，不声称等强。
- 回执原文（db168ba authored 字节）逐字进 `results[].return.output`，不是转述。

### 7.3 见证与回执

| case | 见证（同 target / 同 args / 同 results） | 缺陷语义 | 现行 target 实测 |
| --- | --- | --- | --- |
| `declared-zero-blockers-keeps-pass` | `witnesses/delivery-mut-declared-zero-blockers.scenario.json` | 忽略行首 `BLOCKERS: 0`，把 `P2-1`/`N1` 观察项当缺陷 ⇒ 推翻 PASS 并进修复轮（`status notEquals PASS` + `keyPrefix fix == 1`） | `VIOLATION`，红 `an-anchored-zero-count-keeps-the-pass`、`an-anchored-zero-count-keeps-the-pass/no-repair-round` |
| `declared-blockers-still-repair` | `witnesses/delivery-mut-declared-blockers-still-repair.scenario.json` | 计数与可解析缺陷不一致时硬停 `REVIEW_INCOHERENT`、零修复轮（`status == REVIEW_INCOHERENT`、`rounds == 0`、`keyPrefix fix == 0`） | `VIOLATION`，红 `the-lane-ends-pass-after-the-repair`、`.../rounds`、`no-repair-round-is-ever-dispatched` |

回执 `teeth/delivery--<case>.json` 由真实 rerun 写入（`witnessSha256` 取见证当前字节；
`failedChecks == declaredFailedChecks == 实测集合`；`decisionRef = pi-workflow-simulator#75`，与
`report-missing` 用 #66 同形）。

### 7.4 census

- `r14-r15-pack.ts` 的 `ALL_LEGS` = `LEGS`（30 条 C1 腿）+ 2 条 late 腿；teeth 的「每 case 一条见证 /
  回执」与 contract 的「每 case 有 teeth」「每 case 经 catalog index 可达」断言按 **32** 条运行
  （gate 诊断行：`teeth census: 32 controls rerun over 32 published cases`）。
- `r14-r15-pack-contract.test.ts` 新增「census 名单 == `delivery.pack.json` 发布的 case
  集合」双向对账：新 case 不进 census 名单会以「the R15 census list and the published cases must be the
  same set」变红。
- `catalog-corpus-replay.test.ts` 按树遍历，因此自动重放两条新 case（日志行
  `✔ replays its own expectation: workflow-verdict-routing/delivery--declared-zero-blockers-keeps-pass`）。
- 专门守卫 `test/scenario/late-legs.test.ts`（6 test）按名字钉住两条腿：删掉 case 会以
  「must publish the late leg …」具名变红（corpus replay 无法发现腿被删除）。
- 作者锚守卫 `test/scenario/r14-r15-late-leg-anchors.test.ts`（6 test）：逐腿冻结摘要 == 新增 commit 钉的
  值、`authoredAt` 由摘要派生、re-anchor 必须写进载体 note（digest + `main a0dd87d` + `#69`）、
  人口 25+1=26 与精确成员集 `delivery--declared-zero-blockers-keeps-pass`。

### 7.5 复核命令（本票）

```bash
npm run gate                 # 1017 tests / 1017 pass / 0 fail / 0 skipped / 0 todo（轮 0 的 1011 + 作者锚守卫 6）
npm run catalog:check        # 156 rows over 109 documents
npm run catalog:index        # 重建（改载体/回执后先跑）
npm pack --dry-run --json    # 607 entries（基线 603 + 新增 2 见证 + 2 回执）；负清单 0 命中
```

> 本节的计数是**#75 轮 1 的实测快照**，不是永久基线：#73 合流后基线 gate 已是 1024 tests，
> #74 补 `delivery` 的 `report-missing` 腿后现数为 **1031 tests / 158 rows over
> 110 documents / 611 entries**（#74 的实测见 `docs/evidence/C/projection-fidelity.md` §5.1）。
> 复跑本节命令时应以当前树为准。

## 8. 两条 late R14 腿：从 main `17b8cd0` 补迁移（pi-workflow-simulator#76）

### 8.1 为什么需要补迁

硬切换（#68）删除了 `scenarios/r14-wayfinder-loop`，而 `main` 在 C0 冻结的五条腿（#71）之后又新增了两条
r14 腿。它们**没有任何 catalog 对应物**，直接 merge main 会把它们的判据静默丢掉——与 #75 的 late R15 腿同类。

一手事实（可复现，全部在本 lane 里实跑过）：

- 新增 commit：`git log --diff-filter=A --oneline 72ef780 -- scenarios/r14-wayfinder-loop/{a559,a563}-clean-pass.ts`
  两条都指向 `17b8cd0`（`feat(r14/r16/r17): Aether#528 W2/W3 replay legs …`）。
- 该 commit 已钉现行字节：`git show 17b8cd0:scenarios/r14-wayfinder-loop/definition.ts` 第 26 行
  `TARGET_SHA256 = b6087b14ed69448ad6ed888f8ec631b323d2b1cf6d75fc9aaa0fe90c3c5e1191`，与
  `sha256sum scenarios/catalog/workflow-verdict-routing/targets/wayfinder-loop.js` 相同 ⇒
  **authored-at-pinned**（`authoring.sha256 === target.sha256`、`recordedBy: "pinned"`、`recoverable: true`）。
- 作者字节一直未动：`git diff 17b8cd0 72ef780~1 -- scenarios/r14-wayfinder-loop/` 为空。
- `72ef780`（`chore(cutover)`）把两条腿从 main 删除，commit message 写明「a559/a563 leave main because
  their behavior is migrated to the catalog under #76」⇒ 证据指针必须写**新增 commit**（`main 17b8cd0:…`），
  写分支 tip 会指空。

### 8.2 TS 断言 → JSON check 映射（逐条）

两条腿各自成为**独立单场景载体**（`args` 互不相同，contract #43 §1），`target` 仍钉
`scenarios/catalog/workflow-verdict-routing/targets/wayfinder-loop.js`（`7cde1786…`，字节未变）。

`wayfinder-a559`（Aether#559：注销用户批量观测清理；Aether#559 四条门禁 + 一次性确认令牌 +
观测/财务域边界 + 复用统一任务底座）——`args`/`results` 逐字取自 `17b8cd0:a559-clean-pass.ts`：

| TS 断言 | JSON check / predicate |
| --- | --- |
| `a559-launches-worker-then-reviewer` | 同名 / `launch.sequence@1`（`work-G0-…-R0@1` → `review-G0-…-R0@1`） |
| `brief-pins-the-four-gates-and-the-danger-boundaries` | 同名 / `launch.text@1`（worker task `contains` 13 条：`Aether#559`、lane cwd、G1–G4 原文、`storage_purge`、`个人信息必须保留`、`一次性`、`digest`、`fence`、`#531`、`#533`） |
| `reviewer-gets-the-rejection-and-digest-clauses` | 同名 / `launch.text@1`（3 条 `reviewCmds.cmd` 原文 + `digest`/`零删除`/`fence`/`预览快照`） |
| `every-dispatch-is-well-shaped` | 同名 / `dispatch.shape@1`（task `non-empty-string`、`forbidParams: ["model"]`） |
| `lane-ends-pass` | `lane-ends-pass` / `result.field@1` `/results/0/status == PASS`；`lane-ends-pass/rounds` / `result.field@1` `/results/0/rounds == 0` |

`wayfinder-a563`（Aether#563：pg_repack 受控演练 + 物理回收 Runbook；安全不变量 + A/B 量度清单 +
失败注入三例 + Runbook 要件 + 上游事实自引官方来源）——同样逐字取源：

| TS 断言 | JSON check / predicate |
| --- | --- |
| `a563-launches-worker-then-reviewer` | 同名 / `launch.sequence@1`（`work-F0-…-R0@1` → `review-F0-…-R0@1`） |
| `brief-pins-the-safety-invariant-and-the-measurement-list` | 同名 / `launch.text@1`（worker task `contains` 13 条：`Aether#563`、lane cwd、G1/G2 原文、`storage_reclaim`、`pg_repack`、`VACUUM ANALYZE`、`pg_total_relation_size`、`WAL`、`锁等待`、`失败注入`、`Runbook`、`9355`） |
| `reviewer-gets-the-safety-and-accounting-clauses` | 同名 / `launch.text@1`（2 条 `reviewCmds.cmd` 原文 + `pg_repack`/`分账`/`失败注入`/`Runbook`） |
| `every-dispatch-is-well-shaped` | 同名 / `dispatch.shape@1`（同上） |
| `lane-ends-pass` | `lane-ends-pass` / `result.field@1` `/results/0/status == PASS`；`lane-ends-pass/rounds` / `result.field@1` `/results/0/rounds == 0` |

- `contains` 列表不是手抄：它们是两条 TS 腿里 `for (const needle of [...])` 的数组，按其自身常量（`LANE`、
  `G1`…`G4`）解析后冻结在 `test/scenario/late-r14-legs.ts`；`reviewCmds.cmd` 取自 `ARGS`。
- 断言 census 双向：JSON check 的 base name 集合 == TS 断言名集合（`lane-ends-pass` 用 `/<aspect>` 拆成两条，
  与既有 carrier 同规）；新增/删除任一侧都会在守卫里具名变红。

### 8.3 见证与回执

| 载体 | 见证（同 target / 同 args / 同 results） | 缺陷语义 | 现行 target 实测 |
| --- | --- | --- | --- |
| `wayfinder-a559` | `witnesses/wayfinder-a559-mut-wayfinder-a559.scenario.json` | brief 的 `contains` 追加一个 dispatcher 任务书不可能携带的 matcher（`MUTATION-NOT-IN-BRIEF`） | `VIOLATION`，精确红 `brief-pins-the-four-gates-and-the-danger-boundaries` |
| `wayfinder-a563` | `witnesses/wayfinder-a563-mut-wayfinder-a563.scenario.json` | 同上（追加同一 matcher） | `VIOLATION`，精确红 `brief-pins-the-safety-invariant-and-the-measurement-list` |

- 回执 `teeth/aether-wayfinder-{a559,a563}--aether-wayfinder-{a559,a563}.json` 由**真实 rerun** 写入
  （`witnessSha256` 取见证当前字节：a559 `f444edd0…`、a563 `91c9e109…`；`failedChecks == declaredFailedChecks
  == 实测`；`decisionRef = pi-workflow-simulator#76`，与 #75 同形）。
- 变异是**可判定的**：守卫先跑 case 拿真实 worker task，断言 13/12 条原始 needle 都在其中、而追加 matcher
  不在其中，再用同一 target/args/results 跑见证 ⇒ 红只可能来自那条 matcher，不是轨迹差异。

### 8.4 census 与守卫

- `test/scenario/r14-r15-pack.ts`：`CarrierName` 增两员，`SPECS` 增两条 `authoredAt: "pinned"` 的单场景腿
  ⇒ `LEGS` 30 → 32、`ALL_LEGS` 30+2 → 34。因此 `r14-r15-pack-teeth.test.ts`（34 条控制真实重跑与回执核对）、
  `r14-r15-pack-contract.test.ts`（每 carrier 恰好一份 provenance、每 case 有 teeth、每 case 经 index 可达）与
  `catalog-corpus-replay.test.ts`（按树重放）自动覆盖两条新腿；`RE_ANCHORED_LEGS` 保持 25（两条腿是
  authored-at-pinned，不进 re-anchor 人口）。
- 专门守卫 `test/scenario/late-r14-legs.test.ts`（5 test）按名字钉住两条腿：冻结 args/results/断言映射
  与 provenance 锚（`recordedBy=pinned`、`authoring == target`、evidence 指向 `17b8cd0:…`）／真实行为
  （`PASS`、`rounds 0`、只派 work→review）／见证主张与精确红／回执是真实 rerun／catalog index 可达。
  删掉载体或 census 行会以「must be a published carrier …」或「the migration census must carry …」具名变红——
  tree-walking 的 corpus replay 无法发现「腿被删掉」。
- `docs/evidence/C/r14-r15-migration.md`（本节）与 family `SOURCE.md` 记明来源与 authored-at-pinned。

### 8.5 复核命令（本票实测）

```bash
npm run gate                 # 1038 tests / 1038 pass / 0 fail / 0 cancelled / 0 skipped / 0 todo
npm run catalog:check        # 162 rows over 114 documents（基线 158/110；+2 载体 +2 见证）
npm run catalog:index        # 重建（改载体/回执后先跑）
npm pack --dry-run --json    # 619 entries（基线 611 + 2 载体 + 2 provenance + 2 回执 + 2 见证）；负清单 0 命中
npm run check                # biome + 双 tsconfig typecheck + md 链接
```

基线（本 lane 接手时）：`npm run gate` 1031/1031；本票 +5 守卫 test，`catalog-corpus-replay.test.ts` 按树多收 2 条 case
⇒ 1038。证据：`/mnt/tmp/evidence/pi-workflow-simulator-v2/S8/C76/evidence/**`（每条命令一份五件套）。
