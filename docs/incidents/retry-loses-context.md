# R1 · 重试丢失上文：复验退化成从零重查

> 本页由 `node tools/regenerate-evidence.mjs` 从 `docs/incidents/entries/r1.ts` 渲染，请勿手改；索引见 `README.md`。

| 项 | 值 |
| --- | --- |
| 源事故工单 | `subagent-workflows#21` — reviewSpec 的重试丢失全部上文：`round && null` 恒假，复验退化成从零重查 |
| 语料 | C-1 / E1+E2（run `475-r2`；其重派 `475-r2-t1` 的「worker 上轮交付」一节为空） |
| 关联工单 | `subagent-workflows#24` |
| 场景目录 | `scenarios/r1` |

## 事故

`parallel-chains` 的复验 spec 调用 `reviewerTask(t, round && null)`：`round` 是真值，于是 worker 交付恒为 `null`，第二轮 reviewer 收到空的「worker 上轮交付」，只能从零重查；换了 key 却派了同样的活。

## 证据边界

断言对象是 target 自己写进 prompt 的文本与它自己返回的报告：不证明任何真实 subagent 跑过、commit 存在或工单真的交付。

## 腿（2）

| 腿 | 角色 | 场景 | 目标（SHA-256） | verdict / exit | 精准失败 check | 报告 |
| --- | --- | --- | --- | --- | --- | --- |
| `defect-retry-loses-context` | 缺陷腿 | `scenarios/catalog/retry-context-continuity/parallel-chains-r1-defect.scenario.json` | `scenarios/catalog/retry-context-continuity/targets/parallel-chains-defect.js`<br>`e07aa67e69f5d4fd4be75292c15721f7ee13fcb81ea0cbdfad26475ade851cd3` | VIOLATION / 0 | `retry-carries-current-worker-output` | `.pi/artifacts/runs/catalog/retry-context-continuity--parallel-chains-r1-defect/d2f08fc360302e26a8819c11925a28904ac15198f735294784ed6e3e51775c71/e07aa67e69f5d4fd4be75292c15721f7ee13fcb81ea0cbdfad26475ade851cd3/evidence-defect-retry-loses-context/report.json` |
| `fix-retry-carries-context` | 修复腿 | `scenarios/catalog/retry-context-continuity/parallel-chains-r1-fix.scenario.json` | `scenarios/catalog/retry-context-continuity/targets/parallel-chains-fix-r1.js`<br>`22694ca7d5c9aa03b078417c08e1d9be2fcbf2b913d0ba126c50c67eb7bda624` | PASS / 0 | — | `.pi/artifacts/runs/catalog/retry-context-continuity--parallel-chains-r1-fix/a665a8829d55d41183b1abfbc2efaf7fe537af2b21db1884936cff6d4d67c639/22694ca7d5c9aa03b078417c08e1d9be2fcbf2b913d0ba126c50c67eb7bda624/evidence-fix-retry-carries-context/report.json` |

## 复现

~~~bash
node tools/regenerate-evidence.mjs          # 重生成缺失的报告 + 重渲染本页
node bin/pi-workflow-simulator.mjs run "$PWD/scenarios/catalog/retry-context-continuity/parallel-chains-r1-defect.scenario.json" --cwd "$PWD"
npm test                                    # 报告缺失时就地重生成校验；报告与声明不一致即红
~~~

`.pi/artifacts/runs/` 被 `.gitignore` 忽略：**报告路径是可重生成的相对路径，不是提交物**。
台账声明的 verdict / exit / 精准失败 check 与报告一致才算证据；路径由生产布局函数
`src/report/layout.ts` 计算，运行 id 固定为 `evidence-<腿 id>`，因此在任何机器上重建都落在同一目录。
