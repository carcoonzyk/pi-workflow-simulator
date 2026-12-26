# R7 · 合流误判：reviewer 正文引用他处的字面 VERDICT: FAIL 被当成双裁决

> 本页由 `node tools/regenerate-evidence.mjs` 从 `docs/incidents/entries/r7.ts` 渲染，请勿手改；索引见 `README.md`。

| 项 | 值 |
| --- | --- |
| 源事故工单 | `subagent-workflows#42` — pipeline-lanes 合流误判：reviewer 引用他处的字面 VERDICT: FAIL 被当成双裁决 |
| 语料 | 新增（2026-11-09 run `30a93162`；不在首批 corpus，来源工单 #42） |
| 关联工单 | `subagent-workflows#39`、`pi-workflow-simulator#19` |
| 场景目录 | `scenarios/r7` |

## 事故

载体用 `PASS_RE.test(text) && !FAIL_RE.test(text)` 扫**全文**。lane `b4` 的 reviewer 首行是 `VERDICT: PASS`（`blockers_count: 0`），但在建议里引用了别人的期望裁决 `VERDICT: FAIL`（一条负控腿的夹具约定），于是载体返回 `FAIL_OR_MISSING / 双裁决`：一个真实 PASS 被静默判失败，宿主只能靠人读 frontmatter 纠正。

## 证据边界

断言对象是载体自己返回的 `report.lanes[]` 与它交给 reviewer 的 `task` 文本。缺陷腿跑上游冻结字节；修复/对照腿跑本仓作者写的反事实补丁（#42 未修），故只证明「按裁决行判定能区分这四种形态」，不证明上游已修。

## 腿（6）

| 腿 | 角色 | 场景 | 目标（SHA-256） | verdict / exit | 精准失败 check | 报告 |
| --- | --- | --- | --- | --- | --- | --- |
| `defect-verdict-quoted-fail` | 缺陷腿 | `scenarios/catalog/verdict-line-authority/pipeline-lanes-defect.scenario.json` | `scenarios/catalog/verdict-line-authority/targets/pipeline-lanes-defect.js`<br>`5fdf83ea258f8e7ae8567da137bf2145178c05ed7405c7a47062ddb04d7a7f46` | VIOLATION / 0 | `verdict-line-outranks-quoted-mentions` | `.pi/artifacts/runs/catalog/verdict-line-authority--pipeline-lanes-defect/149550b1605f422e05d30149d042592d3b779d749453a5280efb707d0852769f/5fdf83ea258f8e7ae8567da137bf2145178c05ed7405c7a47062ddb04d7a7f46/evidence-defect-verdict-quoted-fail/report.json` |
| `fix-verdict-line-only` | 修复腿 | `scenarios/catalog/verdict-line-authority/pipeline-lanes-fix.pack.json` | `scenarios/catalog/verdict-line-authority/targets/pipeline-lanes-fix.js`<br>`2677ebc37b9bde9d153b3faea6ab925f099955d08d1776814aaff743b3fd6c80` | PASS / 0 | — | `.pi/artifacts/runs/catalog/verdict-line-authority--pipeline-lanes-fix--fix-verdict-line-only/738c40df50714f709f6e08aca6b395871e09133e1443c12f1e0588f3c9296d69/2677ebc37b9bde9d153b3faea6ab925f099955d08d1776814aaff743b3fd6c80/evidence-fix-verdict-line-only/report.json` |
| `control-quoted-pass` | 控制腿 | `scenarios/catalog/verdict-line-authority/pipeline-lanes-fix.pack.json` | `scenarios/catalog/verdict-line-authority/targets/pipeline-lanes-fix.js`<br>`2677ebc37b9bde9d153b3faea6ab925f099955d08d1776814aaff743b3fd6c80` | PASS / 0 | — | `.pi/artifacts/runs/catalog/verdict-line-authority--pipeline-lanes-fix--control-quoted-pass/738c40df50714f709f6e08aca6b395871e09133e1443c12f1e0588f3c9296d69/2677ebc37b9bde9d153b3faea6ab925f099955d08d1776814aaff743b3fd6c80/evidence-control-quoted-pass/report.json` |
| `control-conflicting-lines` | 控制腿 | `scenarios/catalog/verdict-line-authority/pipeline-lanes-fix.pack.json` | `scenarios/catalog/verdict-line-authority/targets/pipeline-lanes-fix.js`<br>`2677ebc37b9bde9d153b3faea6ab925f099955d08d1776814aaff743b3fd6c80` | PASS / 0 | — | `.pi/artifacts/runs/catalog/verdict-line-authority--pipeline-lanes-fix--control-conflicting-lines/738c40df50714f709f6e08aca6b395871e09133e1443c12f1e0588f3c9296d69/2677ebc37b9bde9d153b3faea6ab925f099955d08d1776814aaff743b3fd6c80/evidence-control-conflicting-lines/report.json` |
| `control-decorated-verdict-line` | 控制腿 | `scenarios/catalog/verdict-line-authority/pipeline-lanes-fix.pack.json` | `scenarios/catalog/verdict-line-authority/targets/pipeline-lanes-fix.js`<br>`2677ebc37b9bde9d153b3faea6ab925f099955d08d1776814aaff743b3fd6c80` | PASS / 0 | — | `.pi/artifacts/runs/catalog/verdict-line-authority--pipeline-lanes-fix--control-decorated-verdict-line/738c40df50714f709f6e08aca6b395871e09133e1443c12f1e0588f3c9296d69/2677ebc37b9bde9d153b3faea6ab925f099955d08d1776814aaff743b3fd6c80/evidence-control-decorated-verdict-line/report.json` |
| `control-missing-verdict` | 控制腿 | `scenarios/catalog/verdict-line-authority/pipeline-lanes-fix.pack.json` | `scenarios/catalog/verdict-line-authority/targets/pipeline-lanes-fix.js`<br>`2677ebc37b9bde9d153b3faea6ab925f099955d08d1776814aaff743b3fd6c80` | PASS / 0 | — | `.pi/artifacts/runs/catalog/verdict-line-authority--pipeline-lanes-fix--control-missing-verdict/738c40df50714f709f6e08aca6b395871e09133e1443c12f1e0588f3c9296d69/2677ebc37b9bde9d153b3faea6ab925f099955d08d1776814aaff743b3fd6c80/evidence-control-missing-verdict/report.json` |

## 复现

~~~bash
node tools/regenerate-evidence.mjs          # 重生成缺失的报告 + 重渲染本页
node bin/pi-workflow-simulator.mjs run "$PWD/scenarios/catalog/verdict-line-authority/pipeline-lanes-defect.scenario.json" --cwd "$PWD"
npm test                                    # 报告缺失时就地重生成校验；报告与声明不一致即红
~~~

`.pi/artifacts/runs/` 被 `.gitignore` 忽略：**报告路径是可重生成的相对路径，不是提交物**。
台账声明的 verdict / exit / 精准失败 check 与报告一致才算证据；路径由生产布局函数
`src/report/layout.ts` 计算，运行 id 固定为 `evidence-<腿 id>`，因此在任何机器上重建都落在同一目录。
