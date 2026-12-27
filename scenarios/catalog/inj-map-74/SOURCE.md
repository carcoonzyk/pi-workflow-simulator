# inj-map-74 — source and evidence

Family `inj-map-74` publishes one carrier scenario together with its mutation witness
and teeth receipts. The authoring draft is
`scenarios/drafts/inj-map-74/inj-74-map.scenario.json` (draft profile; it carries no
catalog-profile evidence fields); the catalog copy adds `source`, `teeth` and
`reviewRef` and pins a package-relative target. `source.kind = synthetic`: the
scenario is an authored replay of the `pi-inject#74` wayfinder workflow (map
`pi-inject#74`, run `f2e1e5c0-1681-4155-a716-88dcb2736b2f`, all child tickets closed —
comment `14392`), not a defect reproduction.

## Target

| 项 | 值 |
| --- | --- |
| 包内资产 | `scenarios/catalog/inj-map-74/targets/inj-74-map.js` |
| sha256 | `bf7d23143a75d5d7dbfa593846716eac05145f2cb4003ae02a47e5112d9b9111` |
| 作者路径 | `.pi/workflows/inj-74-map.js`（draft 记为 `/absolute/project/Workspace/gitea/github/AI/AGENT/PI/PLUIN/pi-inject/.pi/workflows/inj-74-map.js`；固化物化自 onedev 检出同字节文件，sha256 与 draft `target.sha256` 逐字节一致） |
| carrier | `inj-map-74/inj-74-map`（`expect.verdict = PASS`，1 check / 13 launches） |

## 见证与牙齿

| 项 | 值 |
| --- | --- |
| witness | `inj-map-74/witness-audit-skipped`（`expect.verdict = VIOLATION`） |
| witness 资产 | `scenarios/catalog/inj-map-74/targets/witness-audit-skipped.js` |
| witness 资产 sha256 | `dbe27e785b43f9bca87fb90dc9b48ca30234c15e8e9312be5cc07fa860b0b596` |
| 变异 | 末段 `const auditOutcome = settle("audit", await attempt("audit", {...}));` 替换为直接声称 `VERDICT: PASS` 的静态对象：工作流仍返回 `ok: true`，但最终组合审查 `audit` 一次也不派发；witness 的 `results` 表因该 launch 不再发生而移除 `audit` 条目（其余 12 条轨迹不变） |
| 点名失败判据 | `audit-once`（`launch.count@1 key=audit expected=1`，saw 0 actual launches） |
| 回执 | `scenarios/catalog/inj-map-74/teeth/inj-74-map.json`、`scenarios/catalog/inj-map-74/teeth/witness-audit-skipped.json` |
| reviewRef | `pi-inject#74` comment `14392` |

## 证据约定

- `witnesses/witness-audit-skipped.scenario.json`：与 carrier 共享 `source` / `context` /
  `args` / `checks` / `reviewRef`，只把目标换成跳过 audit 的 witness，并把 `expect` 改为
  `VIOLATION` + `failedChecks = ["audit-once"]`；因此唯一红点就是 `audit-once`。
- `teeth/*.json`：每份 catalog 文档一条回执（`reference` / `witnessPath` /
  `witnessSha256` / `verdict` / `failedChecks` / `declaredFailedChecks` / `decisionRef`）。
- `test/scenario/catalog-legs.test.ts` 逐条核对回执是否由当前 witness 字节哈希而来，并用产品自身
  `checkTeeth` 重跑已发布控制；`src/catalog/command.ts` 的 `catalog:index` / `catalog:check`
  负责索引构建与摘要复核。
