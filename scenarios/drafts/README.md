# scenarios/drafts — 作者侧草稿（不进发布包）

草稿是**作者正在写的** JSON v2 场景，尚未经过审核。它们在这里只是为了让新 clone 能
发现它们、让 `validate`/`run` 能按草稿 profile 检查它们：

- 路径形状 `scenarios/drafts/<incident>/<session>/<name>.scenario.json`，三段均为 kebab-case，
  由 `src/drafts/layout.ts` 单点决定；覆盖前旧字节归档为 `revisions/<name>.<oldSha>.scenario.json`。
- 草稿正文**进 Git**（审核要看到确切字节）；只忽略原子写入碎片
  `*.scenario.json.*.tmp`（见 `.gitignore`）。目录用途与留存规则见 OneDev
  `pi-workflow-simulator#40`（B1 预授权裁决见 `#60` 评论 9583）。
- 草稿用 `schemas/v2/scenario.draft.schema.json`（不要求 source/teeth/reviewRef）；
  同一个文件搬进 `scenarios/catalog/` 后再用 catalog profile 校验是**预期**会变严的。

**不进发布包**：`package.json` 的 `files` 只列 `scenarios/catalog`，因此本目录及其内容
既不随 `npm pack` 发布，也不在发布清单里；要共享一份场景，先按
`docs/USAGE.md` §12.3 提升进 catalog。
