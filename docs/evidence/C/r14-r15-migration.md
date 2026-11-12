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
| `delivery.pack.json` | delivery | 13 | LivingMemory `lm-delivery-loop.js` | `6d1af38f…` → `be697301…` |

- **17 条 R14 腿共享同一 Aether 目标**，其中 12 条既有腿的作者时刻摘要与 pinned 不同；5 条 `a5xx` 腿
  （#71 冻结）直接以 pinned 字节为作者时刻锚，不涉及 re-anchor。**13 条 R15 腿**的作者时刻字节不可恢复。
- 五条新腿的 `args` 互不相同（runTag / lane / cwd / evidenceRoot / reviewRounds），按 contract #43 §1
  「每 carrier 一份 target/args/context」各自成为单场景载体文档（`cases.minItems=2` 也不允许单 case pack）。
- 迁移表 `test/scenario/r14-r15-pack.ts` 与两个 carrier 目录逐文件对账（`definition.ts` 是共享模块，不计腿）。

## 2. #69 两条证据链

### 链 A：作者时刻差分（12 条既有 R14 腿 + 5 条 `a5xx` 腿）

- 作者时刻字节 `6dd0d01633420b1665cdce75c1950b71020749989d9dff3b492cb87e1382699a` 冻在
  `test/scenario/fixtures/wayfinder-loop.authoring-6dd0d016.js`（**test-only**：`package.json` 的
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
                 "fixture": "test/scenario/fixtures/wayfinder-loop.authoring-6dd0d016.js" },
  "decision": { "issue": "pi-workflow-simulator#69", "comment": 9688 }
}
```

- 守卫从**元数据**读作者时刻摘要（不再抓散文），并交叉核对：表期望 `authoredAt`、冻结字节实算摘要
  / 旧 TS 模块摘要 / pinned 摘要、载体 `target.sha256`、磁盘字节实算摘要，五处必须一致。
- `source.note` 仍同时写两个摘要，是同一事实的**第二处独立陈述**；两者互相校验。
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
