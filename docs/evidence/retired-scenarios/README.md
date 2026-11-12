# retired-scenarios — 图外回放腿的归档区（不迁移、不执行、不发布）

本目录保存 **不属于地图 #37 终点**、但也不该被删除的 authored 回放腿的原样字节。

| 目录 | 来源 commit | 原路径 | 依据 |
| --- | --- | --- | --- |
| `r16-aether557/` | `17b8cd0` | `scenarios/r16-aether557/557-clean-pass.ts` | 地图 #37 **Out of scope**：主树新出现的 R16/R17 事故资产「不接收、不删除、不迁移」 |
| `r17-aether558/` | `17b8cd0` | `scenarios/r17-aether558/558-clean-pass.ts` | 同上 |

## 为什么放在这里

硬切换（#68/#66）后 `scenarios/` 的顶层契约是 `{candidates, catalog, drafts}`，且不允许 `.ts` 场景
（`test/guards/scenarios-layout.test.ts`）。这两条腿：

- 不在 `tsconfig` 的 include 里（`src/**` + `test/**`），所以本目录**不参与类型检查**；
- 不在 `package.json#files` 里，所以**不进发布包**；
- 用 `git mv` 归档，**字节不变**（sha256 记录在 `/mnt/tmp/evidence/pi-workflow-simulator-v2/S8/main-cutover/sha-{before,after}.txt`）。

## 恢复

```bash
git show 17b8cd0:scenarios/r16-aether557/557-clean-pass.ts
git show 17b8cd0:scenarios/r17-aether558/558-clean-pass.ts
```

如需把它们纳入规则体系，必须另开地图：本图不接收、不迁移。
