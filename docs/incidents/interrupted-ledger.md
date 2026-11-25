# R5 · 中断后已完成子项没有结构化账本，续跑无从下手

> 本页由 `node tools/regenerate-evidence.mjs` 从 `docs/incidents/entries/r5.ts` 渲染，请勿手改；索引见 `README.md`。

| 项 | 值 |
| --- | --- |
| 源事故工单 | `subagent-workflows#33` — workflow 顶层不该被传 timeoutMs：把「composite async 默认无界」写进 schema 描述 + 外层小于子代理预算时告警 + 超时前软收束与已完成子项可续跑 |
| 语料 | D-3 / E1（INV-9；`648e29d` / `69c7c09` 只能靠人读 worktree 找回来） |
| 关联工单 | — |
| 场景目录 | `scenarios/r5` |

## 事故

外层 `timeoutMs` 静默截断内层，第三票在飞时整轮结束：已完成两票的 commit 没有任何机器可读登记，恢复只能重新发现，且无法证明哪些工作已经完成。

## 证据边界

账本是 target 在中断前交给在飞 lane 的结构化声明；场景证明这条声明存在且被携带，不证明真实 commit 存在或真实 session 被续跑。

## 腿（4）

| 腿 | 角色 | 场景 | 目标（SHA-256） | verdict / exit | 精准失败 check | 报告 |
| --- | --- | --- | --- | --- | --- | --- |
| `stop-ledger` | 能力腿 | `scenarios/catalog/interrupted-run-ledger/interrupt-ledger.pack.json` | `scenarios/catalog/interrupted-run-ledger/targets/interrupt-ledger.js`<br>`f5a86299673b7af15d9edfdba46a9a0f3fbb8cea390bcc21189b4f3bfa16cdcf` | PASS / 0 | — | `.pi/artifacts/runs/catalog/interrupted-run-ledger--interrupt-ledger--stop-ledger/05c2772546e5924e65bf0f15ba1c2f6f430a1ef0ccaa631b19e6aa641c98fd15/f5a86299673b7af15d9edfdba46a9a0f3fbb8cea390bcc21189b4f3bfa16cdcf/evidence-stop-ledger/report.json` |
| `stop-no-ledger` | 定向负控 | `scenarios/catalog/interrupted-run-ledger/interrupt-no-ledger.pack.json` | `scenarios/catalog/interrupted-run-ledger/targets/interrupt-no-ledger.js`<br>`28c3c20729a75f649d7c06e3ba3165c0082abd30e764d23135013d258ecc199b` | VIOLATION / 0 | `continuation-carries-completed-ledger` | `.pi/artifacts/runs/catalog/interrupted-run-ledger--interrupt-no-ledger--stop-no-ledger/cf4b052348dbb9f79791769424673ff6a3e6ff26ebe220c3e8c98da1cb5d6b00/28c3c20729a75f649d7c06e3ba3165c0082abd30e764d23135013d258ecc199b/evidence-stop-no-ledger/report.json` |
| `timeout-ledger` | 能力腿 | `scenarios/catalog/interrupted-run-ledger/interrupt-ledger.pack.json` | `scenarios/catalog/interrupted-run-ledger/targets/interrupt-ledger.js`<br>`f5a86299673b7af15d9edfdba46a9a0f3fbb8cea390bcc21189b4f3bfa16cdcf` | PASS / 0 | — | `.pi/artifacts/runs/catalog/interrupted-run-ledger--interrupt-ledger--timeout-ledger/05c2772546e5924e65bf0f15ba1c2f6f430a1ef0ccaa631b19e6aa641c98fd15/f5a86299673b7af15d9edfdba46a9a0f3fbb8cea390bcc21189b4f3bfa16cdcf/evidence-timeout-ledger/report.json` |
| `timeout-no-ledger` | 定向负控 | `scenarios/catalog/interrupted-run-ledger/interrupt-no-ledger.pack.json` | `scenarios/catalog/interrupted-run-ledger/targets/interrupt-no-ledger.js`<br>`28c3c20729a75f649d7c06e3ba3165c0082abd30e764d23135013d258ecc199b` | VIOLATION / 0 | `continuation-carries-completed-ledger` | `.pi/artifacts/runs/catalog/interrupted-run-ledger--interrupt-no-ledger--timeout-no-ledger/cf4b052348dbb9f79791769424673ff6a3e6ff26ebe220c3e8c98da1cb5d6b00/28c3c20729a75f649d7c06e3ba3165c0082abd30e764d23135013d258ecc199b/evidence-timeout-no-ledger/report.json` |

## 复现

~~~bash
node tools/regenerate-evidence.mjs          # 重生成缺失的报告 + 重渲染本页
node bin/pi-workflow-simulator.mjs run "$PWD/scenarios/catalog/interrupted-run-ledger/interrupt-ledger.pack.json" --cwd "$PWD"
npm test                                    # 报告缺失时就地重生成校验；报告与声明不一致即红
~~~

`.pi/artifacts/runs/` 被 `.gitignore` 忽略：**报告路径是可重生成的相对路径，不是提交物**。
台账声明的 verdict / exit / 精准失败 check 与报告一致才算证据；路径由生产布局函数
`src/report/layout.ts` 计算，运行 id 固定为 `evidence-<腿 id>`，因此在任何机器上重建都落在同一目录。
