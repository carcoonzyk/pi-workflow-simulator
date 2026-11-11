# R15 — LivingMemory D1 交付循环载体（`lm-delivery-loop.js`）行为回放

被回放的脚本是**原样字节**的 `LivingMemory/.pi/workflows/lm-delivery-loop.js`
（sha256 `000068c7…a65b`）。args 与宿主对 **LivingMemory#166** 的真实派发同形
（runTag `d1-v1`、lane key `A0`、cwd `/mnt/tmp/lanes/lm166`）。

## 为什么这一组存在

`pi-workflow-simulator` 有五张**尚未固化**的缺陷票，全部来自真实派发事故。本组把它们逐条变成
对**本载体**的可执行断言 —— 不是复述票面，而是让每类失效面在场景里真的可发生：

| 场景 | 钉住的不变量 | 对应风险 |
|---|---|---|
| `clean-pass` | 首轮 PASS 恰好两次派发（work→review），零修复轮、零 oracle | 基线 |
| `fail-then-repair-pass` | 修复轮 **resume** 续跑且**不得同时带 agent**；拿到的是报告**文件指针**而非转述；报告绑定按轮次分文件 | #30 派生路径 + L8 |
| `stall-identity` | 同 id 同 slug 连续两轮 ⇒ `STALLED`（且与 `CAPPED` 同真时 STALLED 优先） | #34 |
| `slug-change-continues` | 同 id 换 slug = 另一件事 ⇒ **不许**判 STALLED，必须继续消耗修复轮 | #34 反向 |
| `capped` | 每轮都是不同机制 ⇒ 不判 STALLED，但 `reviewRounds` 到顶仍 `CAPPED` | 有界终止 |
| `negated-contradiction` | 「本轮**不**声明 CONTRADICTION: yes」这类否定句与 fenced 示例都不触发 oracle；无声明行时 `contradiction` 恒为空 | #31 |
| `oracle-ruling-carried` | 行首 `CONTRADICTION: yes` 才拉一次 oracle，裁决**逐字**进下一轮写者 payload | #31 正控 + L7 |
| `oracle-stop` | `RULING: STOP` ⇒ `ORACLE_STOPPED`，零后续写者（名态而非裸失败） | L7 |
| `worker-throws` | 失败以 **throw** 到达 ⇒ `WORKER_FAILED`，零 review / 零 oracle | #32 形状 A |
| `worker-false-shape` | 同一失败以 **{ok:false}** 到达 ⇒ 同一名态（两种形状不许两种结论） | #32 形状 B |
| `harness-trailer` | 宿主追加的 `Output saved to: …` 尾巴不影响判词解析 | #33 第二例 |
| `task-shape-and-paths` | 每个 task 是非空字符串（数组 brief 按行 join）；output 绑定绝对且互不复用；reviewer 被告知**不重跑全量门禁** | #33 首例 + #30 + L12 |

## 牙齿证明（本组真的抓得住缺陷）

把载体 `declWord` 的 `^` 锚点去掉（退化成全文嗅探，即 #31 事故的写法），复制到
`/mnt/tmp/evidence/r15/mutants/unanchored.js`（sha256 `923a9665…b082`），用同一份否定报告回放：

```text
expectation-matched VIOLATION ['no-oracle-on-negated-mention'] calls=5
```

即：真实载体 PASS、去掉锚点的载体**点名变红**，且红在**目标机制**那一条断言上
（`no-oracle-on-negated-mention`），不是别的地方连带失败。报告留在
`/mnt/tmp/evidence/r15/mutants/unanchored-report.json`。

## 它**不**证明什么

只证明场景内不变量。不构成真实执行、独立审查或验收授权；不覆盖模型行为、真实门禁耗时、
真实 pi 会话文件解析、`resume` 的宿主回执解析（模拟器按设计把 retained run id 逐字透传）。

## 跑法

```bash
cd /absolute/project/Workspace/gitea/github/AI/AGENT/PI/PLUIN/pi-workflow-simulator
for f in scenarios/r15-delivery/*.ts; do
  case "$f" in */definition.ts) continue;; esac
  node bin/pi-workflow-simulator.mjs run "$PWD/$f" \
    --cwd /absolute/project/Workspace/gitea/github/AI/Embed/LivingMemory --json
done
```

要求每条 `outcomeCategory == "expectation-matched"`（`sweep.log` 现存
`/mnt/tmp/evidence/r15/sweep.log`，12/12 rc=0）。

## 已知的模拟器缺口（本组踩到，已单独报票）

**同一路径的场景模块被 ESM 缓存**：编辑 `negated-contradiction.ts` 后重跑同一路径，仍在用
**旧模块**（判词来自旧断言），换一个新文件名立刻 PASS。证据：两个 run 的
`report.json`（`20261111T102244395Z-f81155fe` 变红 / 改名副本 `expectation-matched`）。
影响：修改场景后必须换路径或换进程重跑，否则「改完还是红的」是假的。
