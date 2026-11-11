# Aether#549（地图 Aether#528 · W1-A）：容量策略继承与观测域逻辑字节计量

> 目标：同上载体，摘要 `d33598248cacc333a57769dc98cf3e42e7d339e170d8a51e990c5e6726a9f64d`。

## 腿

| 文件 | 钉住什么 | 实测 |
| --- | --- | --- |
| `549-clean-pass.ts` | 单 lane 两次 launch 顺序；worker task 必须带票号 / 自己的 worktree / 自己的门禁命令 / **宿主钉死的测试模块名 `storage_policy`**（改名字 reviewer 就白跑）/ ADR 锚点（`9271`, `pg_total_relation_size` 禁令）；reviewer task 带宿主两条命令与 C3 | 4/4 passed, calls=2 |

这一组自包含（不 import 共享 `definition.ts`），避免 Codemode 的模块缓存在改完场景后仍用旧定义。

## 边界

同 r10：只证明载体行为，不证明策略继承/字节计量本身。
