# R1–R8 迁移对账表（旧 TS 腿 → 新 catalog 文档）

由 `docs/evidence/C/legs-r1-r8.json` 生成；`ts` 列是该腿在 TypeScript 时代的声明，`json` 列是迁移后 carrier 的真实运行。
两列在 **verdict 与 failedChecks（折回机制名后）** 上逐条相等 —— 见 `test/scenario/catalog-legs.test.ts`。

| # | 旧 TS 腿 | catalog 文档 | case | verdict (ts / json) | failedChecks (ts / json 机制名) |
| --- | --- | --- | --- | --- | --- |
| 1 | `r1/defect-retry-loses-context.ts` | `scenarios/catalog/retry-context-continuity/parallel-chains-r1-defect.scenario.json` | — | VIOLATION / VIOLATION | retry-carries-current-worker-output / retry-carries-current-worker-output |
| 2 | `r1/fix-retry-carries-context.ts` | `scenarios/catalog/retry-context-continuity/parallel-chains-r1-fix.scenario.json` | — | PASS / PASS | — / — |
| 3 | `r2/control-delivered-still-passes.ts` | `scenarios/catalog/delivery-declaration-gate/parallel-chains-r2-fix.pack.json` | `control-delivered-still-passes` | PASS / PASS | — / — |
| 4 | `r2/defect-undelivered-counted-as-passed.ts` | `scenarios/catalog/delivery-declaration-gate/parallel-chains-r2-defect.scenario.json` | — | VIOLATION / VIOLATION | undelivered-not-counted-as-passed / undelivered-not-counted-as-passed |
| 5 | `r2/fix-undelivered-not-counted.ts` | `scenarios/catalog/delivery-declaration-gate/parallel-chains-r2-fix.pack.json` | `fix-undelivered-not-counted` | PASS / PASS | — / — |
| 6 | `r3/control-timeout-already-infra.ts` | `scenarios/catalog/infra-fault-budget/parallel-chains-r3-defect.pack.json` | `control-timeout-already-infra` | PASS / PASS | — / — |
| 7 | `r3/defect-truncation-burns-round.ts` | `scenarios/catalog/infra-fault-budget/parallel-chains-r3-defect.pack.json` | `defect-truncation-burns-round` | VIOLATION / VIOLATION | infra-failure-does-not-consume-a-business-round / infra-failure-does-not-consume-a-business-round |
| 8 | `r3/fix-truncation-is-infra.ts` | `scenarios/catalog/infra-fault-budget/parallel-chains-r3-fix.scenario.json` | — | PASS / PASS | — / — |
| 9 | `r4/defect-wrong-denominator.ts` | `scenarios/catalog/wave-closing-denominator/wave-gate-defect.scenario.json` | — | VIOLATION / VIOLATION | wrong-denominator-does-not-block-later-waves / wrong-denominator-does-not-block-later-waves |
| 10 | `r4/fix-denominator-excludes-skipped.ts` | `scenarios/catalog/wave-closing-denominator/wave-gate-fix.scenario.json` | — | PASS / PASS | — / — |
| 11 | `r6/different-cwd.ts` | `scenarios/catalog/concurrent-write-discipline/concurrent-writers-different-cwd.scenario.json` | — | PASS / PASS | — / — |
| 12 | `r6/read-only-overlap.ts` | `scenarios/catalog/concurrent-write-discipline/concurrent-writers-reader.scenario.json` | — | PASS / PASS | — / — |
| 13 | `r6/same-cwd-overlap.ts` | `scenarios/catalog/concurrent-write-discipline/concurrent-writers-same-cwd.scenario.json` | — | VIOLATION / VIOLATION | same-cwd-write-intervals-must-not-overlap / same-cwd-write-intervals-must-not-overlap |
| 14 | `r6/serial-same-cwd.ts` | `scenarios/catalog/concurrent-write-discipline/serial-writers.scenario.json` | — | PASS / PASS | — / — |
| 15 | `r7/control-conflicting-lines.ts` | `scenarios/catalog/verdict-line-authority/pipeline-lanes-fix.pack.json` | `control-conflicting-lines` | PASS / PASS | — / — |
| 16 | `r7/control-decorated-verdict-line.ts` | `scenarios/catalog/verdict-line-authority/pipeline-lanes-fix.pack.json` | `control-decorated-verdict-line` | PASS / PASS | — / — |
| 17 | `r7/control-missing-verdict.ts` | `scenarios/catalog/verdict-line-authority/pipeline-lanes-fix.pack.json` | `control-missing-verdict` | PASS / PASS | — / — |
| 18 | `r7/control-quoted-pass.ts` | `scenarios/catalog/verdict-line-authority/pipeline-lanes-fix.pack.json` | `control-quoted-pass` | PASS / PASS | — / — |
| 19 | `r7/defect-verdict-quoted-fail.ts` | `scenarios/catalog/verdict-line-authority/pipeline-lanes-defect.scenario.json` | — | VIOLATION / VIOLATION | verdict-line-outranks-quoted-mentions / verdict-line-outranks-quoted-mentions |
| 20 | `r7/fix-verdict-line-only.ts` | `scenarios/catalog/verdict-line-authority/pipeline-lanes-fix.pack.json` | `fix-verdict-line-only` | PASS / PASS | — / — |
| 21 | `r8/control-pass-first-round.ts` | `scenarios/catalog/review-loop-budget/bounded-review.pack.json` | `control-pass-first-round` | PASS / PASS | — / — |
| 22 | `r8/defect-prompt-budget-missing.ts` | `scenarios/catalog/review-loop-budget/parallel-chains-r8-defect.scenario.json` | — | VIOLATION / VIOLATION | review-prompt-carries-executable-budget / review-prompt-carries-executable-budget |
| 23 | `r8/fix-bounded-rounds-exhausted.ts` | `scenarios/catalog/review-loop-budget/bounded-review.pack.json` | `fix-bounded-rounds-exhausted` | PASS / PASS | — / — |
| 24 | `scenarios/r5/stop-ledger.ts` | `scenarios/catalog/interrupted-run-ledger/interrupt-ledger.pack.json` | `stop-ledger` | PASS / PASS | — / — |
| 25 | `scenarios/r5/stop-no-ledger.ts` | `scenarios/catalog/interrupted-run-ledger/interrupt-no-ledger.pack.json` | `stop-no-ledger` | VIOLATION / VIOLATION | continuation-carries-completed-ledger / continuation-carries-completed-ledger |
| 26 | `scenarios/r5/timeout-ledger.ts` | `scenarios/catalog/interrupted-run-ledger/interrupt-ledger.pack.json` | `timeout-ledger` | PASS / PASS | — / — |
| 27 | `scenarios/r5/timeout-no-ledger.ts` | `scenarios/catalog/interrupted-run-ledger/interrupt-no-ledger.pack.json` | `timeout-no-ledger` | VIOLATION / VIOLATION | continuation-carries-completed-ledger / continuation-carries-completed-ledger |

覆盖：27 腿；来源：R5 rows: git show d53e176:scenarios/r5/*.ts (modules deleted in #63); R1-R8 rows: a two-sided live run recorded during the migration
