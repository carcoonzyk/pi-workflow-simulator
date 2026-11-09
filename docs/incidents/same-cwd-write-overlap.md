# R6 · 同一 worktree 的并发写者只是文档约定；只读 lane 进写者槽

> 本页由 `node tools/regenerate-evidence.mjs` 从 `docs/incidents/entries/r6.ts` 渲染，请勿手改；索引见 `README.md`。

| 项 | 值 |
| --- | --- |
| 源事故工单 | `subagent-workflows#25` — 载体形状缺口：pipeline-lanes 无「只读 lane」形态 ⇒ 只读复核被派成写者并在集成分支留下未还原探针 |
| 语料 | A-4 / E-1（`#25` 的只读 lane 形态缺口与同 worktree 双写者） |
| 关联工单 | `subagent-workflows#26` |
| 场景目录 | `scenarios/r6` |

## 事故

「同一 worktree 并发写者 ≤ 1」只在文档里；`pipeline-lanes` 把只读复核以 `agent: "worker"` 派进写者槽，在集成分支留下未还原探针，而它自己报 `git status --porcelain` 0 行。

## 证据边界

`cwd` 与写路径都是场景写在 launch params 里的声明；写区间是内核自己的单调事件号，不是墙钟、也不读文件系统。场景不证明任何文件真的被写过。

## 腿（4）

| 腿 | 角色 | 场景 | 目标（SHA-256） | verdict / exit | 精准失败 check | 报告 |
| --- | --- | --- | --- | --- | --- | --- |
| `same-cwd-overlap` | 缺陷腿 | `scenarios/r6/same-cwd-overlap.ts` | `scenarios/r6/targets/concurrent-writers.js`<br>`210b3cf58a5054d0fcfa0f4a3dc0e88a0dcbe62865e222c38d04bb5945d03383` | VIOLATION / 0 | `same-cwd-write-intervals-must-not-overlap` | `artifacts/runs/same-cwd-overlap/210b3cf58a5054d0fcfa0f4a3dc0e88a0dcbe62865e222c38d04bb5945d03383/evidence-same-cwd-overlap/report.json` |
| `different-cwd` | 控制腿 | `scenarios/r6/different-cwd.ts` | `scenarios/r6/targets/concurrent-writers.js`<br>`210b3cf58a5054d0fcfa0f4a3dc0e88a0dcbe62865e222c38d04bb5945d03383` | PASS / 0 | — | `artifacts/runs/different-cwd/210b3cf58a5054d0fcfa0f4a3dc0e88a0dcbe62865e222c38d04bb5945d03383/evidence-different-cwd/report.json` |
| `read-only-overlap` | 控制腿 | `scenarios/r6/read-only-overlap.ts` | `scenarios/r6/targets/concurrent-writers.js`<br>`210b3cf58a5054d0fcfa0f4a3dc0e88a0dcbe62865e222c38d04bb5945d03383` | PASS / 0 | — | `artifacts/runs/read-only-overlap/210b3cf58a5054d0fcfa0f4a3dc0e88a0dcbe62865e222c38d04bb5945d03383/evidence-read-only-overlap/report.json` |
| `serial-same-cwd` | 控制腿 | `scenarios/r6/serial-same-cwd.ts` | `scenarios/r6/targets/serial-writers.js`<br>`d336cd03689f945c781e5b57e216e3b87cc04e593fb8240a8ae98b2c9ec415a9` | PASS / 0 | — | `artifacts/runs/serial-same-cwd/d336cd03689f945c781e5b57e216e3b87cc04e593fb8240a8ae98b2c9ec415a9/evidence-serial-same-cwd/report.json` |

## 复现

~~~bash
node tools/regenerate-evidence.mjs          # 重生成缺失的报告 + 重渲染本页
node bin/pi-workflow-simulator.mjs run "$PWD/scenarios/r6/same-cwd-overlap.ts" --cwd "$PWD"
npm test                                    # 报告缺失时就地重生成校验；报告与声明不一致即红
~~~

`artifacts/runs/` 被 `.gitignore` 忽略：**报告路径是可重生成的相对路径，不是提交物**。
台账声明的 verdict / exit / 精准失败 check 与报告一致才算证据；路径由生产布局函数
`src/report/layout.ts` 计算，运行 id 固定为 `evidence-<腿 id>`，因此在任何机器上重建都落在同一目录。
