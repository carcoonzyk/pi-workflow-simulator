# R14 — wayfinder 循环载体（Aether#553）行为回放

被回放的脚本是**原样字节**的 `.pi/workflows/wayfinder-loop.js`（sha256 `6dd0d016…`）。
args 与宿主对 **Aether#552** 的真实派发一致（`Aether/.pi/workflows/aether-528-pgclean/552.args.json`）。

## 为什么这一组存在

`pi-workflow-simulator` 有五张**尚未固化**的缺陷票，全部来自真实派发事故。本组把它们
逐条变成对**本载体**的可执行断言 —— 不是复述票面，而是让每类失效面在场景里真的可发生：

| 场景 | 钉住的不变量 | 对应风险 |
|---|---|---|
| `clean-pass` | 首轮 PASS 恰好两次派发，不烧修复轮 | 基线 |
| `fail-then-repair-pass` | 修复轮 **resume** 续跑且**不得同时带 agent**；拿到的是报告**文件指针**而非转述；每轮报告绑定按轮次分文件 | #30 派生路径 + L8 |
| `stall-identity` | 同 id 同 slug 连续两轮 ⇒ `STALLED`（且与 `CAPPED` 同真时 STALLED 优先） | #34 |
| `slug-change-continues` | 同 id 换 slug = 另一件事 ⇒ **不许**判 STALLED，必须继续消耗修复轮 | #34 反向 |
| `negated-contradiction` | 散文提及 / 否定句 / fenced 示例里的 `CONTRADICTION: yes` 不触发 oracle | #31 |
| `oracle-ruling-carried` | 行首 `CONTRADICTION: yes` 才拉一次 oracle，裁决**逐字**进下一轮写者 payload | #31 正控 + L7 |
| `oracle-stop` | `RULING: STOP` ⇒ `ORACLE_STOPPED`，零后续写者（名态而非裸失败） | L7 |
| `worker-throws` | 失败以 **throw** 到达 ⇒ `WORKER_FAILED`，零 review / 零 oracle | #32 形状 A |
| `worker-false-shape` | 同一失败以 **{ok:false}** 到达 ⇒ 同一名态（两种形状不许两种结论） | #32 形状 B |
| `harness-trailer` | 宿主追加的 `Output saved to: …` 尾巴不影响判词解析 | #33 第二例 |
| `task-shape-and-paths` | 每个 task 是非空字符串（数组 brief 按行 join）；output 绑定绝对且互不复用 | #33 首例 + #30 |

## 它抓到过的真机缺陷（这才是它的价值）

`fail-then-repair-pass` 首跑就让载体暴露了 **L8 修复轮 `runs.run resume and agent are mutually
exclusive`** —— 修复路径在真机上会 100% 在派发前被拒（`calls: 0`）。仓内 34 条 harness 场景当时全绿，
因为它的 mock 只记录调用、不校验这条参数互斥契约。Aether#553 因此被重开并修死（`0ff5f33b0`）。

## 它**不**证明什么

只证明场景内不变量。不构成真实执行、独立审查或验收授权；不覆盖模型行为、真实门禁耗时、
或 `resume` 的宿主回执解析（模拟器按设计把 retained run id 逐字透传）。

## 跑法

```bash
cd /absolute/project/Workspace/gitea/github/AI/AGENT/PI/PLUIN/pi-workflow-simulator
for f in scenarios/r14-wayfinder-loop/*-*.ts; do
  node bin/pi-workflow-simulator.mjs run "$PWD/$f" --cwd /absolute/project/Workspace/gitea/github/AI/API/Aether --json
done
```
要求每条 `outcomeCategory == "expectation-matched"`。
