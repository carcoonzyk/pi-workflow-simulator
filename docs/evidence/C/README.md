# 开工 C / C2：R1–R8 迁移台账（pi-workflow-simulator#63）

- Lane：`/mnt/tmp/lanes/pws-C2`，分支 `lane/pws-C2`，单写者
- 本轮权威指令：`#38` comment 9655（路径契约裁决）与 `#39` comment 9661（谓词准入裁决）；
  两者冲突处以更晚的 9661 为准，地图 `#37` Decisions 已记 supersede
- 一切数字来自真实命令与真实运行；叙述本身不是证据

## 1. 谓词准入（11 → 14）

| 事实 | 值 |
| --- | --- |
| 新增（仅新增） | `launch.lifecycle@1`、`launch.result@1`、`run.execution@1` |
| 既有 11 个 | ID@version / 参数 Schema / 语义 / `contractVersion=2` **零改动** |
| census | `test/predicates/registry.test.ts` 硬编码 14，四路双向断言 |
| 准入前 digest | `9d190d64a54e0b3835faddc17e9bfa725aaf10b5bff36ba86e7e36bf53ce51e7`（测试内钉住） |
| 准入后 digest | `e6d1e0ec0ca1ca3a708f30cc3440e6917e12c44c96709f6403e3fb20ac5d79e0` |

TDD 红：三个 ID 在旧注册表上分别以 `unknown-predicate` 精准红（编译通过、运行期红），
随后 census 在旧实现上同时红（`ids` 全等与 `size`/`length`）。

## 2. 路径契约与存量改写（W9/oracle 裁决）

- Schema：新增 `$defs/packageRelativePath`（拒绝前导 `/`、反斜杠、盘符、空段、`.`、`..`、尾 `/`）
  与 `$defs/catalogAssetPath`（同一 grammar + 必须以 `scenarios/catalog/` 开头）；
  `$defs/target.path` 与 `$defs/teethControl.report` 由「仅绝对」改为 `oneOf[绝对, 包根相对]`；
  catalog profile 再把两者收紧为 `catalogAssetPath`（指针分别是 `/target/path` 与 `/teeth/controls/N/report`）。
- 运行时单一 resolver：`src/scenario/compile/path.ts`（realpath + `path.relative` containment + 普通文件）；
  `src/preflight/target.ts::resolveTargetPath` 复用同一 `packageRootOf`，因此 `validate` 与 preflight 不会各自解释同一相对路径。
- 存量普查（真实数据，与裁决一致）：**28 份文档、28 个绝对 `target.path`、50 个绝对 `report` 字段、25 份回执**。
  本轮全部改写为包根相对，并把 C1 现行两个 target 字节**原样冻结**到
  `scenarios/catalog/workflow-verdict-routing/targets/`（sha256 不变：
  `7cde1786…e7fb` 与 `be697301…7b6e`）。
- `target.sha256` 不变；`scenarioSha256`/witness 摘要与 `catalog.index.json` 重算（33 份文档 / 57 行）。

## 3. R5 迁移（27 条腿中的 4 条，试点地位等同 C1 的 R14/R15）

载体：`scenarios/catalog/interrupted-run-ledger/`

| 载体 | case | 旧 TS 腿 | verdict | failedChecks |
| --- | --- | --- | --- | --- |
| `interrupt-ledger.pack.json` | stop-ledger | `scenarios/r5/stop-ledger.ts` | PASS | `[]` |
| `interrupt-ledger.pack.json` | timeout-ledger | `scenarios/r5/timeout-ledger.ts` | PASS | `[]` |
| `interrupt-no-ledger.pack.json` | stop-no-ledger | `scenarios/r5/stop-no-ledger.ts` | VIOLATION | 4 条 ledger 读（映射回 TS 名 = `continuation-carries-completed-ledger`） |
| `interrupt-no-ledger.pack.json` | timeout-no-ledger | `scenarios/r5/timeout-no-ledger.ts` | VIOLATION | 同上 |

差分判据：`test/scenario/r5-json-migration.test.ts` 用**同一 cwd/home** 跑两侧，比较
`execution.outcome`、`verdict`，并把 JSON check 名映射回 TS 名后比较失败集合
（JSON 名 = TS 名或 `<TS 名>/<aspect>`，与 R14/R15 同一约定）。

### 3.1 准入反证（probe 5 翻案）

`scenarios/catalog/interrupted-run-ledger/witnesses/witness-broken-premise.scenario.json`：
同一 target/args/results/checks，只把 lane-b 也 resolve（事故前提为假）。

| 侧 | execution | verdict | failedChecks |
| --- | --- | --- | --- |
| 旧 TS 判据（probe 5 记录） | completed | **VIOLATION** | `interrupted-lane-stays-pending`、`settled-and-pending-work-coexist`、`interrupted-run-does-not-report-success` |
| 11 谓词最强写法（准入前） | completed | PASS（假绿） | `[]` |
| 本轮 JSON（14 谓词） | completed | **VIOLATION** | **原三条，零额外项** |

这是「准入是否真起作用」的判据，已固化成常驻断言（同上测试文件第 2 条）。

## 4. 未完成的部分（本轮不做，按票面「不做域外」处置）

R1、R2、R3、R4、R6、R7、R8 共 **23 条腿 / 14 个载体**仍为旧 TS 形态；
其专项变异（last marker 已在 R5 落地、wildcard/declaration/no-overlap/prompt budget 未落地）
随对应载体迁移一并交付。R5 的旧 TS 模块**保留**作为差分对照侧，与 R14/R15 同一形态。

## 5. 复核命令

```bash
npm run gate
npm run catalog:check
npm pack --dry-run --json
```

证据原文（命令、原始流、rc、t0/t1）在宿主证据树 `W9b/C2/evidence/` 下，逐目录 `cmd.txt` /
`stdout-stderr.log` / `rc.txt` / `t0.txt` / `t1.txt`。
