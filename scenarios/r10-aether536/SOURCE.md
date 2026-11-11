# Aether#536（地图 Aether#528 · W0）：观测明细与财务事实解耦

> 目标：Aether 仓内已治理载体 `.pi/workflows/governed-lane.js`（Aether#527 ADR）。
> 目标摘要 at authoring: `d33598248cacc333a57769dc98cf3e42e7d339e170d8a51e990c5e6726a9f64d`（改动载体 = 另一个目标，不是静默重定向）。

## 为什么需要这一组

载体本身有仓内契约测试（`tests/orchestration/governed_lane_carrier_test.mjs` +
`scripts/guards/governed_lane_carrier_guard.sh`），但那组测试用 mock 派发验证 C1..C6。
这里补的是**这一次真实派发**的不变量：args 原样、launch 顺序、修复轮携带上轮 blocker 原文、
子失败按 throw 建模时屏障仍然生效。

## 腿

| 文件 | 钉住什么 | 实测 |
| --- | --- | --- |
| `clean-pass.ts` | 恰好 worker+reviewer 两次 launch 且顺序固定；lane PASS 且 `rounds=0`；worker task 带票号/自己的 cwd/自己的门禁命令；reviewer task 带宿主 reviewCmds 的 `timeout 900 bash -lc` 包裹与 C3 条款 | 5/5 passed, calls=2 |
| `clean-pass-r1.ts` | 换 `runTag` ⇒ 派生 key 变化后仍恰好两次 launch；修复轮 task 必须逐条带 W1/W2/W6/W7/W8 处方编号（不许被压成「修一下 P2」） | 4/4 passed, calls=2 |
| `review-fail-then-pass.ts` | reviewer 首轮 FAIL ⇒ 修复 worker **原样**收到 blocker 文本 ⇒ 第二轮 PASS；`rounds=1`，不再多烧一轮 | 3/3 passed, calls=4 |
| `worker-fails-barrier.ts` | 子代理失败按 **throw** 建模（pi-workflow-simulator#32 的保真教训）：载体 catch 后仍判失败；`retries=2` 恰好两次 launch；前一条不绿时第二条 lane **一次都不派**；死掉的 worker 不消耗 reviewer 轮 | 4/4 passed, calls=2 |

## 怎么跑

```bash
node bin/pi-workflow-simulator.mjs run \
  "$PWD/scenarios/r10-aether536/clean-pass.ts" \
  --cwd /absolute/project/Workspace/gitea/github/AI/API/Aether --json
```

必须 `outcomeCategory == "expectation-matched"`。

## 边界

PASS 只证明**场景内不变量**：它不派发真实子代理，不证明 Aether#536 的财务解耦正确，
也不构成合流/验收授权。票据层面的证据在 OneDev `Aether#536` 评论与 `/mnt/tmp/tmp/a536/`。
