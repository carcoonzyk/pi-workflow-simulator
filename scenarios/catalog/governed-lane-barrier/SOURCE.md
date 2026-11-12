# governed-lane-barrier — source and evidence

Family migrated by `pi-workflow-simulator#67` (lane C3) from the frozen authored input of
`pi-workflow-simulator#71` (commit `13229c7`, ruling comment 9694).

## Target

| 项 | 值 |
| --- | --- |
| 包内资产 | `scenarios/catalog/governed-lane-barrier/targets/governed-lane.js` |
| sha256 | `d33598248cacc333a57769dc98cf3e42e7d339e170d8a51e990c5e6726a9f64d` |
| 来源仓 | `Aether` @ `/absolute/project/Workspace/gitea/github/AI/API/Aether` |
| 来源路径 | `.pi/workflows/governed-lane.js` |
| 作者时刻摘要 | `d3359824…`（**等于**现行摘要：没有 re-anchor） |

`R10`、`R11`、`R12`、`R13` 四组腿共用这**一份**字节。归族判据是契约 #43 §3：family 描述失效机制
（lane 串行硬屏障 + 有界修复轮 + 派发形状），carrier 描述逻辑目标载体；只有同
family+carrier+targetSha+**相同 args** 才同 pack，所以四组 args 各不相同的腿各成一份 carrier 文档：

| carrier | case | 回链 |
| --- | --- | --- |
| `governed-lane`（pack） | `clean-pass`、`review-fail-then-pass` | 合成回放（`rationale` 在 `meta.source`） |
| `clean-pass-r1` | 1 | 合成回放 |
| `worker-fails-barrier` | 1 | `pi-workflow-simulator#32`（throw 建模 + 串行屏障） |
| `clean-pass-2` | 1 | 合成回放 |
| `clean-pass` | 1 | 合成回放 |
| `bounded-rounds-r3` | 1 | 合成回放（reviewRounds=3 是有界，不是无界循环） |
| `clean-pass-3` | 1 | 合成回放 |
| `hardening-r1` | 1 | 合成回放 |
| `resume-guard-r2` | 1 | 合成回放 |
| `worker-fails-barrier-2` | 1 | `pi-workflow-simulator#32` |

“合成回放”指：args 是一次真实派发的原样 args，但**没有任何缺陷票**为这次运行立案，因此期望结果表是
作者证据（`source.kind = "synthetic"` + `rationale`），而不是把一张无关的缺陷票挂到它名下。
完整对账在 `test/scenario/r9-r13-pack-docs.test.ts`（双向）。

## 证据约定

- `witnesses/<carrier>-mut-<carrier|case>.scenario.json`：每条 case 一个**保轨迹**变异见证。三组的变异
  分别是：去掉宿主点名 review 命令（派发形状断言红）、改掉 reviewer 判词（携带断言红）、把
  `retries` 降到 1 并只留一条 throw（重试上界断言红）。
- `teeth/<witness>.json`：该见证的真实 rerun 回执。
- `provenance/<carrier>.json`：作者时刻与钉住摘要、决策票。
