# retired-scenarios — 图外回放腿的归档区（不迁移、不执行、不发布）

本目录保存 **不属于地图 #37 终点**、但也不该被删除的 authored 回放腿的原样**内容**。

| 文件 | 来源 commit | 原路径 | 依据 |
| --- | --- | --- | --- |
| `r16-aether557/557-clean-pass.ts.txt` | `17b8cd0` | `scenarios/r16-aether557/557-clean-pass.ts` | 地图 #37 **Out of scope**：主树新出现的 R16/R17 事故资产「不接收、不删除、不迁移」 |
| `r17-aether558/558-clean-pass.ts.txt` | `17b8cd0` | `scenarios/r17-aether558/558-clean-pass.ts` | 同上 |

## 为什么是 `.ts.txt` 且放在这里

硬切换（#68/#66）后 `scenarios/` 的顶层契约是 `{candidates, catalog, drafts}`，且不允许 `.ts` 场景
（`test/guards/scenarios-layout.test.ts`）。这两条腿：

- 用 `git mv` 归档并改后缀为 `.ts.txt`：**内容字节不变**（sha256 `bd153060…` / `7ea2d163…`，与归档前相同），
  但不被 `test/checks/predicates-census` 的 TS 域、也不被 `tsc`（`src/**` + `test/**`）当成可执行源；
- 不在 `package.json#files` 里，所以**不进发布包**。

## 恢复

```bash
git show 17b8cd0:scenarios/r16-aether557/557-clean-pass.ts
git show 17b8cd0:scenarios/r17-aether558/558-clean-pass.ts
```

如需把它们纳入规则体系，必须另开地图：本图不接收、不迁移。
