# smoke5bugs-2 — source and evidence

Family `smoke5bugs-2` publishes three carrier scenarios together with one
defect-reproduction witness and teeth receipts per carrier. The authoring drafts are
`scenarios/drafts/smoke5bugs-2/w2-20261218/pij5-two-bugs.scenario.json`,
`scenarios/drafts/smoke5bugs-2/w3-20261218/pij5-absorb-repair.scenario.json` and
`scenarios/drafts/smoke5bugs-2/w4-20261218/pij5-round3-closeout.scenario.json`
(draft profile); each catalog copy adds the catalog-profile evidence fields (`source`,
`teeth`, `reviewRef`) and pins a package-relative target. `pij5-two-bugs` is a synthetic
replay (`source.kind = synthetic`, rationale names `pi-inject#60/#61`); the other two
reproduce closed incident tickets (`source.kind = incident`, issues `pi-inject#60/#61/#62`
and `pi-inject#60/#61/#62/#63`).

## Targets

| 包内资产 | sha256 | 作者路径（draft 记录） | carrier |
| --- | --- | --- | --- |
| `scenarios/catalog/smoke5bugs-2/targets/smoke-5bugs-inject.js` | `15596b585823253dd14b4c34cdad75f3289b098430add4e410ec05348519960d` | `.pi/workflows/smoke-5bugs-inject.js` | `smoke5bugs-2/pij5-two-bugs`（`expect.verdict = PASS`） |
| `scenarios/catalog/smoke5bugs-2/targets/smoke-5bugs-inject-repair.js` | `7eb5d708ae57f098526202b78a7333570fbad2362c15beb589c89fe591816f42` | `.pi/workflows/smoke-5bugs-inject-repair.js` | `smoke5bugs-2/pij5-absorb-repair`（`expect.verdict = PASS`） |
| `scenarios/catalog/smoke5bugs-2/targets/smoke-5bugs-inject-round3.js` | `300cba47b32e1b4033cea6a3bb4d41f60fdee9e10b78a958f46b798f42f047d0` | `/mnt/tmp/workflows/pij/smoke-5bugs-inject-round3.js` | `smoke5bugs-2/pij5-round3-closeout`（`expect.verdict = PASS`） |

## 见证与牙齿

| carrier | witness（`expect.verdict = VIOLATION`） | witness 资产 / sha256 | 变异 | 点名失败判据 | 回执 | reviewRef |
| --- | --- | --- | --- | --- | --- | --- |
| `pij5-two-bugs` | `smoke5bugs-2/witness-pij5-merge-order` | `targets/witness-pij5-merge-order.js` / `51673a699adf0353d41a8f3218f321e662d55109bcbabb819905e7320ad16be5` | `MERGE_ORDER = [60, 61]` → `[61, 60]`（保留轨迹，只改合流顺序） | `merge-task-serial-order` | `teeth/pij5-two-bugs.json`、`teeth/witness-pij5-merge-order.json` | `pi-inject#60` comment `14104` |
| `pij5-absorb-repair` | `smoke5bugs-2/witness-pijr-no-root-npm-ci` | `targets/witness-pijr-no-root-npm-ci.js` / `eeeca78023855692ee1cba8a5881ea787988c0ad425f4395b294379be92d45cd` | `mergeTask()` 第 2 步「仓库根 `npm install` 后必须 `npm ci` 成功」→「lane worktree 内 `npm install` 即可」 | `merge-task-npm-ci-and-cleanup` | `teeth/pij5-absorb-repair.json`、`teeth/witness-pijr-no-root-npm-ci.json` | `pi-inject#62` comment `14106` |
| `pij5-round3-closeout` | `smoke5bugs-2/witness-pij3-lenient-completion` | `targets/witness-pij3-lenient-completion.js` / `6f75f1e9b09fbda4f712a137f57ede0430e37e799b54d2e5e512823daec8ff3c` | `repairTask()` 第 8 步「首行硬性 `DONE:` / `ABORT:` + `GATE_EXIT` 等逐行声明」→「自行说明进度即可」 | `repair-task-demands-completion-declaration` | `teeth/pij5-round3-closeout.json`、`teeth/witness-pij3-lenient-completion.json` | `pi-inject#63` comment `14108` |

witness 资产路径均在 `scenarios/catalog/smoke5bugs-2/` 下；每份 witness 与对应
carrier 共享 `args` / `results` / `checks`，只把目标换成上述变异脚本，因此唯一红点就是
表内点名的失败判据。

## 证据约定

- `witnesses/witness-*.scenario.json`：catalog profile 的缺陷复现见证，`expect.verdict = VIOLATION`
  且 `expect.failedChecks` 与 `teeth.controls[0].failedChecks` 逐项一致。
- `teeth/*.json`：每份 catalog 文档一条回执（`reference` / `witnessPath` /
  `witnessSha256` / `verdict` / `failedChecks` / `declaredFailedChecks` / `decisionRef`）；
  carrier 回执与 witness 回执指向同一 witness 字节。
- `test/scenario/catalog-legs.test.ts` 逐条核对回执是否由当前 witness 字节哈希而来，并用产品自身
  `checkTeeth` 重跑已发布控制；`src/catalog/command.ts` 的 `catalog:index` / `catalog:check`
  负责索引构建与摘要复核。
