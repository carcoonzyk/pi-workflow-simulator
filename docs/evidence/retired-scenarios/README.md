# retired-scenarios — 图外回放腿的归档区（原件保留、已固化、不执行、不发布）

本目录保存 **不属于地图 #37 终点**、但也不该被删除的 authored 回放腿的原样**内容**。
地图 #79 已把这两条腿**固化**为 catalog carrier（`pi-workflow-simulator#81`），本目录的职责因此收敛为
「原字节保全 + 可追溯」：**运行**走 catalog 的 JSON 资产，不恢复 `.ts` 执行后缀。

| 文件 | 来源 commit | 原路径 | 依据 |
| --- | --- | --- | --- |
| `r16-aether557/557-clean-pass.ts.txt` | `17b8cd0` | `scenarios/r16-aether557/557-clean-pass.ts` | 地图 #37 **Out of scope**（#77 归档）；地图 #79 / #81 已固化为 `clean-pass-4` |
| `r17-aether558/558-clean-pass.ts.txt` | `17b8cd0` | `scenarios/r17-aether558/558-clean-pass.ts` | 同上（固化为 `clean-pass-5`） |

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

## 已固化（地图 #79）

两条腿已在 `scenarios/catalog/governed-lane-barrier/` 下成为单场景 carrier，原 5 条（R16）/ 4 条（R17）
断言的名称与强度逐条保留，不再回读本目录的字节：

| 归档原件 | catalog carrier | provenance | mutation 见证 / 回执 |
| --- | --- | --- | --- |
| `r16-aether557/557-clean-pass.ts.txt` | `clean-pass-4.scenario.json` | `provenance/clean-pass-4.json` | `witnesses/clean-pass-4-mut-clean-pass-4.scenario.json` / `teeth/clean-pass-4-mut-clean-pass-4.json` |
| `r17-aether558/558-clean-pass.ts.txt` | `clean-pass-5.scenario.json` | `provenance/clean-pass-5.json` | `witnesses/clean-pass-5-mut-clean-pass-5.scenario.json` / `teeth/clean-pass-5-mut-clean-pass-5.json` |

provenance 记录来源 commit `17b8cd0`、归档字节 sha256（`bd153060…` / `7ea2d163…`）与目标摘要
`d3359824…`（authoring == current，无 re-anchor）。运行与判定一律走 JSON 资产：本目录不参与 preflight、
不参与 `tsc`、不进发布包。
