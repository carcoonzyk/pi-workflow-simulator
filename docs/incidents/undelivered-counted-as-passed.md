# R2 · 零交付假绿灯：文本 PASS 压过 `ticket_delivered: false`

> 本页由 `node tools/regenerate-evidence.mjs` 从 `docs/incidents/entries/r2.ts` 渲染，请勿手改；索引见 `README.md`。

| 项 | 值 |
| --- | --- |
| 源事故工单 | `subagent-workflows#22` — isPass 只看文本 VERDICT ⇒「PASS 但零交付」记成通过；集成尾段缺零提交前置检查 |
| 语料 | A-2 / E1（run `a40febef`） |
| 关联工单 | `subagent-workflows#23`、`subagent-workflows#26` |
| 场景目录 | `scenarios/r2` |

## 事故

reviewer 自己写下 `ticket_delivered: false` 与 0 行 `git diff main..lane`，却输出 `VERDICT: PASS`；载体只读文本裁决，把该票记 `stage: "pass"` 并计入 `summary.passed`。

## 证据边界

`ticket_delivered: false` 是场景提供的结构化声明，不是 Git 事实；本场景只证明载体是否采纳这条声明，不证明任何票真的没落地。

## 腿（3）

| 腿 | 角色 | 场景 | 目标（SHA-256） | verdict / exit | 精准失败 check | 报告 |
| --- | --- | --- | --- | --- | --- | --- |
| `defect-undelivered-counted-as-passed` | 缺陷腿 | `scenarios/catalog/delivery-declaration-gate/parallel-chains-r2-defect.scenario.json` | `scenarios/catalog/retry-context-continuity/targets/parallel-chains-defect.js`<br>`e07aa67e69f5d4fd4be75292c15721f7ee13fcb81ea0cbdfad26475ade851cd3` | VIOLATION / 0 | `undelivered-not-counted-as-passed` | `.pi/artifacts/runs/catalog/delivery-declaration-gate--parallel-chains-r2-defect/56f6b2f610e9d48beddfcc97911d69d6bae5ee8846b67bc981523cc33c4e10a1/e07aa67e69f5d4fd4be75292c15721f7ee13fcb81ea0cbdfad26475ade851cd3/evidence-defect-undelivered-counted-as-passed/report.json` |
| `fix-undelivered-not-counted` | 修复腿 | `scenarios/catalog/delivery-declaration-gate/parallel-chains-r2-fix.pack.json` | `scenarios/catalog/delivery-declaration-gate/targets/parallel-chains-fix-r2.js`<br>`0b6d6ce8702208adb3a4503ae485744bd0307a79ef24cee2e39ba59e7f5a33d8` | PASS / 0 | — | `.pi/artifacts/runs/catalog/delivery-declaration-gate--parallel-chains-r2-fix--fix-undelivered-not-counted/0e9f37642108065c7fe155f11a31a057fc7c41da2d4a63aee111289a1b961afb/0b6d6ce8702208adb3a4503ae485744bd0307a79ef24cee2e39ba59e7f5a33d8/evidence-fix-undelivered-not-counted/report.json` |
| `control-delivered-still-passes` | 控制腿 | `scenarios/catalog/delivery-declaration-gate/parallel-chains-r2-fix.pack.json` | `scenarios/catalog/delivery-declaration-gate/targets/parallel-chains-fix-r2.js`<br>`0b6d6ce8702208adb3a4503ae485744bd0307a79ef24cee2e39ba59e7f5a33d8` | PASS / 0 | — | `.pi/artifacts/runs/catalog/delivery-declaration-gate--parallel-chains-r2-fix--control-delivered-still-passes/0e9f37642108065c7fe155f11a31a057fc7c41da2d4a63aee111289a1b961afb/0b6d6ce8702208adb3a4503ae485744bd0307a79ef24cee2e39ba59e7f5a33d8/evidence-control-delivered-still-passes/report.json` |

## 复现

~~~bash
node tools/regenerate-evidence.mjs          # 重生成缺失的报告 + 重渲染本页
node bin/pi-workflow-simulator.mjs run "$PWD/scenarios/catalog/delivery-declaration-gate/parallel-chains-r2-defect.scenario.json" --cwd "$PWD"
npm test                                    # 报告缺失时就地重生成校验；报告与声明不一致即红
~~~

`.pi/artifacts/runs/` 被 `.gitignore` 忽略：**报告路径是可重生成的相对路径，不是提交物**。
台账声明的 verdict / exit / 精准失败 check 与报告一致才算证据；路径由生产布局函数
`src/report/layout.ts` 计算，运行 id 固定为 `evidence-<腿 id>`，因此在任何机器上重建都落在同一目录。
