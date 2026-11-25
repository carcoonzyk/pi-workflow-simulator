# R8 · 复核环没有可执行的终止：reviewer 可无限展开，票面第一项没判

> 本页由 `node tools/regenerate-evidence.mjs` 从 `docs/incidents/entries/r8.ts` 渲染，请勿手改；索引见 `README.md`。

| 项 | 值 |
| --- | --- |
| 源事故工单 | `subagent-workflows#19` — reviewerTask 缺可执行的终止兜底与输出预算：散文规则不可执行，reviewer 可无限展开（4/8 次失效实测） |
| 语料 | 新增（2026-11-09 run `a40febef`，8 次里 4 次无可用裁决；来源工单 #19） |
| 关联工单 | `pi-workflow-simulator#28`、`subagent-workflows#23` |
| 场景目录 | `scenarios/r8` |

## 事故

`reviewerTask()` 只有散文预算（「只做 1 处原子变异反证」「不要重复 worker 的全量门禁」），没有次数/时长/输出上限，也没有「到点必判」。`475-r2` 把同一条门禁跑了 12 次、变异还原 20 次、耗掉 60 分钟墙钟后被杀，票面第一条验收项仍未判定 —— 对载体而言「没有裁决」与「判失败」不可区分。

## 证据边界

缺陷腿跑上游冻结字节，断言它真的交给 reviewer 的提示词缺四要素（commit 核查 / 命令上限 / 到点必判 / LIE）。有界与无界两形态是作者写的机制对照脚本，不是原脚本逐字重放：原文没有可冻结的 cap。有界腿证明「持续 FAIL 会在第 3 轮以 ROUNDS_EXHAUSTED 收束并保留每轮证据」；无界形态只在测试里以 `unknown-call`（虚拟 watchdog，零墙钟）暴露为 SIMULATION_ERROR。

## 腿（3）

| 腿 | 角色 | 场景 | 目标（SHA-256） | verdict / exit | 精准失败 check | 报告 |
| --- | --- | --- | --- | --- | --- | --- |
| `defect-prompt-budget-missing` | 缺陷腿 | `scenarios/catalog/review-loop-budget/parallel-chains-r8-defect.scenario.json` | `scenarios/catalog/retry-context-continuity/targets/parallel-chains-defect.js`<br>`e07aa67e69f5d4fd4be75292c15721f7ee13fcb81ea0cbdfad26475ade851cd3` | VIOLATION / 0 | `review-prompt-carries-executable-budget` | `.pi/artifacts/runs/catalog/review-loop-budget--parallel-chains-r8-defect/701c3d20f2b4bf57df02338b93915997b6f45474875f77f213142b22dd567a53/e07aa67e69f5d4fd4be75292c15721f7ee13fcb81ea0cbdfad26475ade851cd3/evidence-defect-prompt-budget-missing/report.json` |
| `fix-bounded-rounds-exhausted` | 修复腿 | `scenarios/catalog/review-loop-budget/bounded-review.pack.json` | `scenarios/catalog/review-loop-budget/targets/bounded-review.js`<br>`848419a047727890252fd3d97fdce598147acee44ed5f3fd71bef0d8d7a662d0` | PASS / 0 | — | `.pi/artifacts/runs/catalog/review-loop-budget--bounded-review--fix-bounded-rounds-exhausted/8bc66bb1954bb601b515a8582343187207041f76c8582ac739b6789a9ecf8ba6/848419a047727890252fd3d97fdce598147acee44ed5f3fd71bef0d8d7a662d0/evidence-fix-bounded-rounds-exhausted/report.json` |
| `control-pass-first-round` | 控制腿 | `scenarios/catalog/review-loop-budget/bounded-review.pack.json` | `scenarios/catalog/review-loop-budget/targets/bounded-review.js`<br>`848419a047727890252fd3d97fdce598147acee44ed5f3fd71bef0d8d7a662d0` | PASS / 0 | — | `.pi/artifacts/runs/catalog/review-loop-budget--bounded-review--control-pass-first-round/8bc66bb1954bb601b515a8582343187207041f76c8582ac739b6789a9ecf8ba6/848419a047727890252fd3d97fdce598147acee44ed5f3fd71bef0d8d7a662d0/evidence-control-pass-first-round/report.json` |

## 复现

~~~bash
node tools/regenerate-evidence.mjs          # 重生成缺失的报告 + 重渲染本页
node bin/pi-workflow-simulator.mjs run "$PWD/scenarios/catalog/review-loop-budget/parallel-chains-r8-defect.scenario.json" --cwd "$PWD"
npm test                                    # 报告缺失时就地重生成校验；报告与声明不一致即红
~~~

`.pi/artifacts/runs/` 被 `.gitignore` 忽略：**报告路径是可重生成的相对路径，不是提交物**。
台账声明的 verdict / exit / 精准失败 check 与报告一致才算证据；路径由生产布局函数
`src/report/layout.ts` 计算，运行 id 固定为 `evidence-<腿 id>`，因此在任何机器上重建都落在同一目录。
