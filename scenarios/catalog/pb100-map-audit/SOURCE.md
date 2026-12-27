# pb100-map-audit — source and evidence

Family `pb100-map-audit` publishes one carrier scenario together with its mutation
witness and teeth receipts. The authoring draft is
`scenarios/drafts/pb100-map-audit/current/final-static-v1.scenario.json` (draft
profile; it carries no `source` / `teeth` / `reviewRef`); the catalog copy adds the
catalog-profile evidence fields (`source`, `teeth`, `reviewRef`) and pins a
package-relative target. `source.kind = synthetic`: the scenario is an authored
replay of the `pi-bookmark#100` final map-audit workflow (`pb100-map-final.js`)
launched with its static payload (no args; real run
`a55c460c-9f12-416b-b886-ad05568a9284`, map `pi-bookmark#100`, tickets
`pi-bookmark#111/#112/#113/#114/#89`, base
`1cfec855523773eab82a1ee9cbcbc7894a1d124d`; comment `14584`), not a defect
reproduction. `context.cwd` is pinned to `/mnt/tmp/wfsim-143-cwd` (a caller
`--cwd` still overrides it; the draft carried the machine path `/absolute/project`).

## Value triage（#127 四判据，固化前）

| 草稿路径 | KEEP/DROP | 事故可溯 | 不重复 | 牙齿咬 | 非环境偶发 | 依据 |
| --- | --- | --- | --- | --- | --- | --- |
| `scenarios/drafts/pb100-map-audit/current/final-static-v1.scenario.json` | **KEEP** | ✅ | ✅ | ✅ | ✅ | ① 来源可核：`source.kind = synthetic` 的 rationale 点名真实 `pi-bookmark#100` 整图终审派发（脚本 `pb100-map-final.js`、静态 payload、真实 Run `a55c460c-9f12-416b-b886-ad05568a9284`、评论 `14584`），终审结论见 `pi-bookmark#100` 评论 `14585`（fresh map_audit R3 `VERDICT: PASS`，deviation=NONE，intent_aligned=true，blockers=0，wiring_gaps=0，权威报告 `map-review-r3-result.md`）；authoring target 现文件 sha256 `48f4e97b…` 等于 draft `target.sha256`；② 不重复：固化前 192 个 catalog case 与 draft exact-case digest `532a604e…`、target sha `48f4e97b…` 零碰撞；固化后其余 192 个 case 与 carrier digest `3b81b082…` / witness digest `8321ff60…` / target sha `48f4e97b…` / `26e8287c…` 及 reference 零碰撞，无 `exact-duplicate` / `mechanism-candidate`（`triage-r0-01/02`）；③ 牙齿咬：mutation witness 去掉正文身份兜底后实跑 `VIOLATION`，failed set 精确等于 `["aggregate-ok","base-preserved","pass-status"]`（脚本返回 `status=AUDIT_INCOHERENT`），回执 sha 与 witness 字节一致，并由 `catalog-legs` 重跑与变异证红；④ 非环境偶发：target 物化为包根相对 catalog 资产，脚本无 `Date/process/fetch/setTimeout/require/import()/node:fs` 依赖；独立 cwd + 独立 home + 空 env 复跑 PASS/VIOLATION 不变（`triage-r0-03-isolation`），公开树 GitHub Actions 四 job 绿。 |

结论：1/1 KEEP → 真固化进 `scenarios/catalog/pb100-map-audit/`；无 DROP。

## Target

| 项 | 值 |
| --- | --- |
| 包内资产 | `scenarios/catalog/pb100-map-audit/targets/pb100-map-final.js` |
| sha256 | `48f4e97bfa889752cc5c21a9c1c96f125c2e04a3819f9631784594d5f7d4b50d` |
| 作者路径 | `/absolute/project/.pi/workflows/pb100-map-final.js`（draft 记录路径；固化时逐字节物化进 catalog target，sha256 与 draft `target.sha256` 逐字节相符） |
| carrier | `pb100-map-audit/final-static-v1`（`expect.verdict = PASS`，8 checks / 1 launch） |
| 运行上下文 | `context.cwd = /mnt/tmp/wfsim-143-cwd`（caller 仍可用 `--cwd` 覆盖） |

## 见证与牙齿

| 项 | 值 |
| --- | --- |
| witness | `pb100-map-audit/witness-body-identity-dropped`（`expect.verdict = VIOLATION`） |
| witness 资产 | `scenarios/catalog/pb100-map-audit/targets/witness-body-identity-dropped.js` |
| witness 资产 sha256 | `26e8287c296ea2066f09129f24931fb9c9f8d5155acb39bfb25d2986332da8b3` |
| 变异 | `mapMatches` 去掉正文身份兜底：`auditMap ? auditMap === payload.mapRef : auditBody.includes(payload.mapRef)` → `auditMap === payload.mapRef`。draft 的审计输出没有 `MAP_REF:` 声明行（脚本仍从 `- Merge_Status` / `- Base_Revision` 解析对应 marker，但身份核对的两个声明行 `MAP_REF:` / `REVISION:` 均缺失，映射身份走正文 `# pi-bookmark#100 整图终审` 兜底），故脚本以 `AUDIT_INCOHERENT` 拒绝该 PASS 结果（`ok:false`、`status:AUDIT_INCOHERENT`、`integratedRevision:""`） |
| 点名失败判据 | `aggregate-ok`、`base-preserved`、`pass-status` |
| 回执 | `scenarios/catalog/pb100-map-audit/teeth/final-static-v1.json`、`scenarios/catalog/pb100-map-audit/teeth/witness-body-identity-dropped.json` |
| witness scenario sha256 | `5088012c8aa0aa8566c860cbdb2840dde7c3635e1a88a5555f38ab2e6b059cde` |
| reviewRef | `pi-bookmark#100` comment `14585` |

## 证据约定

- `witnesses/witness-body-identity-dropped.scenario.json`：与 carrier 共享
  `source` / `context` / `args` / `results` / `checks` / `reviewRef`，只把目标换成
  去掉正文身份兜底的 witness，并把 `expect` 改为 `VIOLATION` +
  `failedChecks = ["aggregate-ok","base-preserved","pass-status"]`。
- `teeth/*.json`：每份 catalog 文档一条回执（`reference` / `witnessPath` /
  `witnessSha256` / `verdict` / `failedChecks` / `declaredFailedChecks` / `decisionRef`）。
- `test/scenario/catalog-legs.test.ts` 逐条核对回执是否由当前 witness 字节哈希而来，并用产品自身
  `checkTeeth` 重跑已发布控制；`src/catalog/command.ts` 的 `catalog:index` / `catalog:check`
  负责索引构建与摘要复核。
