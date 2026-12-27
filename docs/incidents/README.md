# 事故证据台账（R1–R8）

> 本页与 8 个事故页由 `node tools/regenerate-evidence.mjs` 从 `docs/incidents/ledger.ts` 渲染，请勿手改。
> 台账数据源：`docs/incidents/entries/r{1..8}.ts`；机器校验：`test/docs/incident-ledger.test.ts`。

| # | 事故 | 源事故工单 | 场景 | 缺陷腿精准失败 check | 缺陷腿报告（可重生成） |
| --- | --- | --- | --- | --- | --- |
| R1 | [重试丢失上文：复验退化成从零重查](retry-loses-context.md) | `subagent-workflows#21` | `scenarios/r1` | `retry-carries-current-worker-output` | `.pi/artifacts/runs/catalog/retry-context-continuity--parallel-chains-r1-defect/d2f08fc360302e26a8819c11925a28904ac15198f735294784ed6e3e51775c71/e07aa67e69f5d4fd4be75292c15721f7ee13fcb81ea0cbdfad26475ade851cd3/evidence-defect-retry-loses-context/report.json` |
| R2 | [零交付假绿灯：文本 PASS 压过 `ticket_delivered: false`](undelivered-counted-as-passed.md) | `subagent-workflows#22` | `scenarios/r2` | `undelivered-not-counted-as-passed` | `.pi/artifacts/runs/catalog/delivery-declaration-gate--parallel-chains-r2-defect/56f6b2f610e9d48beddfcc97911d69d6bae5ee8846b67bc981523cc33c4e10a1/e07aa67e69f5d4fd4be75292c15721f7ee13fcb81ea0cbdfad26475ade851cd3/evidence-defect-undelivered-counted-as-passed/report.json` |
| R3 | [上游截断被当成票没做对，吃掉业务评审轮次](truncation-burns-round.md) | `subagent-workflows#20` | `scenarios/r3` | `infra-failure-does-not-consume-a-business-round` | `.pi/artifacts/runs/catalog/infra-fault-budget--parallel-chains-r3-defect--defect-truncation-burns-round/69906847d263b5297ccbb87960d86d61a29b284896ba0574b5523c22efabd947/e07aa67e69f5d4fd4be75292c15721f7ee13fcb81ea0cbdfad26475ade851cd3/evidence-defect-truncation-burns-round/report.json` |
| R4 | [多波收口分母错误：被跳过的 lane 让后续波全不跑](wrong-denominator.md) | `subagent-workflows#14` | `scenarios/r4` | `wrong-denominator-does-not-block-later-waves` | `.pi/artifacts/runs/catalog/wave-closing-denominator--wave-gate-defect/c5637ad086112b4eed30def742a07be9dcd76d034de5d44fb7caf4fe15c7d8f8/25e6f119cd5aeeb5fc875fb26dca3729e4bf595508f529d8a76f62ac360363b8/evidence-defect-wrong-denominator/report.json` |
| R5 | [中断后已完成子项没有结构化账本，续跑无从下手](interrupted-ledger.md) | `subagent-workflows#33` | `scenarios/r5` | `continuation-carries-completed-ledger` | `.pi/artifacts/runs/catalog/interrupted-run-ledger--interrupt-no-ledger--stop-no-ledger/cf4b052348dbb9f79791769424673ff6a3e6ff26ebe220c3e8c98da1cb5d6b00/28c3c20729a75f649d7c06e3ba3165c0082abd30e764d23135013d258ecc199b/evidence-stop-no-ledger/report.json` |
| R6 | [同一 worktree 的并发写者只是文档约定；只读 lane 进写者槽](same-cwd-write-overlap.md) | `subagent-workflows#25` | `scenarios/r6` | `same-cwd-write-intervals-must-not-overlap` | `.pi/artifacts/runs/catalog/concurrent-write-discipline--concurrent-writers-same-cwd/2790283926d0b3f6a0122891f724bd453350f53954e9f08511d0f5192a074921/210b3cf58a5054d0fcfa0f4a3dc0e88a0dcbe62865e222c38d04bb5945d03383/evidence-same-cwd-overlap/report.json` |
| R7 | [合流误判：reviewer 正文引用他处的字面 VERDICT: FAIL 被当成双裁决](quoted-verdict-fails-a-pass.md) | `subagent-workflows#42` | `scenarios/r7` | `verdict-line-outranks-quoted-mentions` | `.pi/artifacts/runs/catalog/verdict-line-authority--pipeline-lanes-defect/149550b1605f422e05d30149d042592d3b779d749453a5280efb707d0852769f/5fdf83ea258f8e7ae8567da137bf2145178c05ed7405c7a47062ddb04d7a7f46/evidence-defect-verdict-quoted-fail/report.json` |
| R8 | [复核环没有可执行的终止：reviewer 可无限展开，票面第一项没判](unbounded-review-burns-rounds.md) | `subagent-workflows#19` | `scenarios/r8` | `review-prompt-carries-executable-budget` | `.pi/artifacts/runs/catalog/review-loop-budget--parallel-chains-r8-defect/701c3d20f2b4bf57df02338b93915997b6f45474875f77f213142b22dd567a53/e07aa67e69f5d4fd4be75292c15721f7ee13fcb81ea0cbdfad26475ade851cd3/evidence-defect-prompt-budget-missing/report.json` |

合计 8 个事故 / 27 条腿：缺陷腿 VIOLATION 且只红在点名的那一条 check，修复腿与控制腿 PASS。

## 怎么读这张表

- **源事故工单** 是事故被真实报告的地方（`subagent-workflows`）；本仓不自动回写、不自动投稿。
- **场景** 是复现该事故的已提交模块；同一事故的多条腿共用 args / 结果表 / checks，只有 target 或结局机制不同。
- **精准失败 check** 是缺陷腿唯一变红的那条断言；修复腿与控制腿必须一条都不红。
- **缺陷腿报告** 指向真实 `report.json` 的相对路径。`.pi/artifacts/runs/` 被 gitignore，所以它是**可重生成路径**而不是提交物：
  缺少时 `npm test` 会就地重生成再校验，重生成失败则明确报错并指路 `node tools/regenerate-evidence.mjs`（不会 skip 冒充通过）。

## 复核

~~~bash
node tools/regenerate-evidence.mjs   # 缺哪份补哪份，并重渲染本目录的 markdown
npm test                             # 覆盖完整、digest 一致、报告与声明一致、工单号格式合法
npm run typecheck
~~~

## 边界

每条腿只断言 target 自己发布的事实（它返回的报告、它写进 prompt 的文本、它声明的 cwd / 写路径）。
真实 Git / 工单 / 文件事实需要只读事实适配器，v0.1 不提供，见 `docs/evidence/B/unsupported.md`。
