# round-loop-gating — source and evidence

Family migrated by `pi-workflow-simulator#67` (lane C3) from the frozen authored input of
`pi-workflow-simulator#71` (commit `13229c7`, ruling comment 9694).

## Target

| 项 | 值 |
| --- | --- |
| 包内资产 | `scenarios/catalog/round-loop-gating/targets/p5-w5-loop.js` |
| sha256 | `43a644247d62e12bd314d67eca5a61e2c6df31500755e639c1125ce9ca9559b3` |
| 来源仓 | `LivingMemory` @ `/absolute/project/Workspace/gitea/github/AI/Embed/LivingMemory` |
| 来源路径 | `.pi/workflows/lm-p5-w5-loop.js` |
| 作者时刻摘要 | `e1a32e36…`（**等于**现行摘要：没有 re-anchor） |

`.pi/workflows` 不受版本控制，所以来源仓里没有可引用的 commit；冻结方式是**字节副本**（本
`targets/` 文件）加上机读的 `provenance/<carrier>.json`（`authoring.sha256` / `recordedBy` /
`recoverable` / `evidence`）。因为作者时刻的字节就是现行的字节，这里不需要 R14/R15 式分级保全：
`authoring.sha256 === target.sha256`，`test/scenario/r9-r13-pack-provenance.test.ts` 逐条断言。

## 载体

| carrier | case | 摘要 |
| --- | --- | --- |
| `loop`（pack） | 13 | `clean-pass`、`block-not-last`、`fail-then-pass`、`fake-pass`、`harness-trailer`、`integration-state-line`、`negated-contradiction`、`oracle-continue`、`oracle-stop`、`preflight-blocked-does-not-wedge`、`preflight-unparsed-proceeds`、`stall`、`verdict-frontmatter` |
| `loop-resume-rounds` | 1 | 续跑：判词按文件路径移交，被复盘的 lane 不重建 |

`stall` 与 `negated-contradiction`/`block-not-last`/`fake-pass`/`verdict-frontmatter` 分别回链
`pi-workflow-simulator#34` 与 `#31`；`loop-resume-rounds` 回链 `#30`。完整对账表在
`test/scenario/r9-r13-pack-docs.test.ts`（票 → carrier+case ↔ `meta.source.issues`，双向）。

## 证据约定

- `witnesses/<carrier>-mut-<case>.scenario.json`：每条 case 一个**保轨迹**变异见证（改判词/预检/合流内容，
  不改 launch 数量），故红是断言触发的 `VIOLATION`，不是运行器故障。
- `teeth/<witness>.json`：该见证的**真实 rerun** 回执（verdict / observed = declared / 见证字节摘要）。
- `provenance/<carrier>.json`：作者时刻与钉住摘要、决策票。

机器核对在 `test/scenario/r9-r13-pack{,-census,-differential,-teeth,-provenance}.ts`：
断言 census 双向、四轴差分（TS 模块 vs JSON case）、teeth rerun、provenance census。
