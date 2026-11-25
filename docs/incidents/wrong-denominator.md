# R4 · 多波收口分母错误：被跳过的 lane 让后续波全不跑

> 本页由 `node tools/regenerate-evidence.mjs` 从 `docs/incidents/entries/r4.ts` 渲染，请勿手改；索引见 `README.md`。

| 项 | 值 |
| --- | --- |
| 源事故工单 | `subagent-workflows#14` — 载体 5 收敛：onedev-wave 并 aether-ag-waves + pvault-wave-gate |
| 语料 | D-1 / E1（第三方独立验收 `aether-ag-waves` 撞出；ADR-016） |
| 关联工单 | `subagent-workflows#7` |
| 场景目录 | `scenarios/r4` |

## 事故

收口分母取「本波声明的 lane」，而 `passed` 只含真跑过的 lane；prep 打 `MERGED` 的 lane 永不进 `passed`，于是一个跳过就判定本波未收口并 `break`，后续波静默不跑。

## 证据边界

`MERGED` / `INTEGRATED` / `LANE_AHEAD` 是 prep 输出里的场景声明；场景证明载体按该声明跳过与计数，不证明任何 Git 事实成立。

## 腿（2）

| 腿 | 角色 | 场景 | 目标（SHA-256） | verdict / exit | 精准失败 check | 报告 |
| --- | --- | --- | --- | --- | --- | --- |
| `defect-wrong-denominator` | 缺陷腿 | `scenarios/catalog/wave-closing-denominator/wave-gate-defect.scenario.json` | `scenarios/catalog/wave-closing-denominator/targets/wave-gate-defect.js`<br>`25e6f119cd5aeeb5fc875fb26dca3729e4bf595508f529d8a76f62ac360363b8` | VIOLATION / 0 | `wrong-denominator-does-not-block-later-waves` | `.pi/artifacts/runs/catalog/wave-closing-denominator--wave-gate-defect/c5637ad086112b4eed30def742a07be9dcd76d034de5d44fb7caf4fe15c7d8f8/25e6f119cd5aeeb5fc875fb26dca3729e4bf595508f529d8a76f62ac360363b8/evidence-defect-wrong-denominator/report.json` |
| `fix-denominator-excludes-skipped` | 修复腿 | `scenarios/catalog/wave-closing-denominator/wave-gate-fix.scenario.json` | `scenarios/catalog/wave-closing-denominator/targets/wave-gate-fix.js`<br>`37fa371178b3a812cb25a024c8239fb5b96e5b50222c842d774e4df3f8560dde` | PASS / 0 | — | `.pi/artifacts/runs/catalog/wave-closing-denominator--wave-gate-fix/f9d814498af5cef571c2d1b36b4d8dd2c6a7f762daa06cbc98d3fd2bc2325f67/37fa371178b3a812cb25a024c8239fb5b96e5b50222c842d774e4df3f8560dde/evidence-fix-denominator-excludes-skipped/report.json` |

## 复现

~~~bash
node tools/regenerate-evidence.mjs          # 重生成缺失的报告 + 重渲染本页
node bin/pi-workflow-simulator.mjs run "$PWD/scenarios/catalog/wave-closing-denominator/wave-gate-defect.scenario.json" --cwd "$PWD"
npm test                                    # 报告缺失时就地重生成校验；报告与声明不一致即红
~~~

`.pi/artifacts/runs/` 被 `.gitignore` 忽略：**报告路径是可重生成的相对路径，不是提交物**。
台账声明的 verdict / exit / 精准失败 check 与报告一致才算证据；路径由生产布局函数
`src/report/layout.ts` 计算，运行 id 固定为 `evidence-<腿 id>`，因此在任何机器上重建都落在同一目录。
