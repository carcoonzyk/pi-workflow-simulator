# Aether#548（地图 Aether#528 · W1-B）：持久化清理任务底座

> 目标：同上载体，摘要 `d33598248cacc333a57769dc98cf3e42e7d339e170d8a51e990c5e6726a9f64d`。

## 腿

| 文件 | 钉住什么 | 实测 |
| --- | --- | --- |
| `548-clean-pass.ts` | 单 lane 两次 launch；worker task 必须带票号 / cwd / 门禁命令 / 模块名 `storage_task` / ADR 两条硬点（`fence`、`预览快照`）/ `CLEANUP_TIER_ORDER_SQL`；reviewer 带宿主命令与 C3 | 4/4 passed, calls=2 |
| `bounded-rounds-r3.ts` | **`reviewRounds=3` 是有界的**：连 FAIL 四轮时恰好 3 次 `fix-`、4 次 review，随后 `verdict=FAIL`、`rounds=3`、`stoppedAt.stage="review"`。提到 3 之前必须先有这条，否则等于把无界循环放进生产派发 | 2/2 passed, calls=8 |

## 这一票真机发生了什么（供后来者对照）

Aether#548 用 `reviewRounds=2` 连跑三轮：R0 FAIL(2) → R1 FAIL(1) → R2 FAIL(1)，载体按设计停派。
宿主的处置不是再派一次「加固守卫」，而是把 reviewer forensics 的结论收敛成**一条可判定的不变量**
（`role-CASE 计数一致` + 参数化比较对象 + 专属负控），并把 `reviewRounds` 提到 3 重跑 —— R3 PASS。

这条腿就是「提到 3」之前用的那次校验。

## 边界

同 r10。租约/fence/游标/预览的**行为**证据在 `storage_task` 的 21 条 PG 同形用例里，不在这里。
