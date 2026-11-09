# R3 · 上游截断被当成票没做对，吃掉业务评审轮次

> 本页由 `node tools/regenerate-evidence.mjs` 从 `docs/incidents/entries/r3.ts` 渲染，请勿手改；索引见 `README.md`。

| 项 | 值 |
| --- | --- |
| 源事故工单 | `subagent-workflows#20` — INFRA_RE 缺「上游截断」签名：provider 抖动被当成票没做对，吃掉评审轮次 |
| 语料 | B-1 / E1（run `a40febef`，子 run `440-r2` / `440-r3`） |
| 关联工单 | — |
| 场景目录 | `scenarios/r3` |

## 事故

两次 provider 截断（`Upstream response was truncated before completion (no finish event)`）不匹配 13 项 `INFRA_RE`，被记成实质 FAIL 并吃掉该票的 `maxReview:3`；同批 `timed out` 却被自动重派，说明缺口是精确的一类。

## 证据边界

故障文本是注入的子结果，不是真实 provider 故障；场景只证明分类缺口把环境故障变成业务轮次消耗，不证明代码侧本来是绿的。

## 腿（3）

| 腿 | 角色 | 场景 | 目标（SHA-256） | verdict / exit | 精准失败 check | 报告 |
| --- | --- | --- | --- | --- | --- | --- |
| `defect-truncation-burns-round` | 缺陷腿 | `scenarios/r3/defect-truncation-burns-round.ts` | `scenarios/fixtures/parallel-chains/defect/parallel-chains.js`<br>`e07aa67e69f5d4fd4be75292c15721f7ee13fcb81ea0cbdfad26475ade851cd3` | VIOLATION / 0 | `infra-failure-does-not-consume-a-business-round` | `artifacts/runs/defect-truncation-burns-round/e07aa67e69f5d4fd4be75292c15721f7ee13fcb81ea0cbdfad26475ade851cd3/evidence-defect-truncation-burns-round/report.json` |
| `fix-truncation-is-infra` | 修复腿 | `scenarios/r3/fix-truncation-is-infra.ts` | `scenarios/fixtures/truncation/fix/parallel-chains.js`<br>`b277e08eb5f2f9b5d9303319301fa5e9bd5b6adc6b758b6d61c15ad1bdcb1708` | PASS / 0 | — | `artifacts/runs/fix-truncation-is-infra/b277e08eb5f2f9b5d9303319301fa5e9bd5b6adc6b758b6d61c15ad1bdcb1708/evidence-fix-truncation-is-infra/report.json` |
| `control-timeout-already-infra` | 控制腿 | `scenarios/r3/control-timeout-already-infra.ts` | `scenarios/fixtures/parallel-chains/defect/parallel-chains.js`<br>`e07aa67e69f5d4fd4be75292c15721f7ee13fcb81ea0cbdfad26475ade851cd3` | PASS / 0 | — | `artifacts/runs/control-timeout-already-infra/e07aa67e69f5d4fd4be75292c15721f7ee13fcb81ea0cbdfad26475ade851cd3/evidence-control-timeout-already-infra/report.json` |

## 复现

~~~bash
node tools/regenerate-evidence.mjs          # 重生成缺失的报告 + 重渲染本页
node bin/pi-workflow-simulator.mjs run "$PWD/scenarios/r3/defect-truncation-burns-round.ts" --cwd "$PWD"
npm test                                    # 报告缺失时就地重生成校验；报告与声明不一致即红
~~~

`artifacts/runs/` 被 `.gitignore` 忽略：**报告路径是可重生成的相对路径，不是提交物**。
台账声明的 verdict / exit / 精准失败 check 与报告一致才算证据；路径由生产布局函数
`src/report/layout.ts` 计算，运行 id 固定为 `evidence-<腿 id>`，因此在任何机器上重建都落在同一目录。
