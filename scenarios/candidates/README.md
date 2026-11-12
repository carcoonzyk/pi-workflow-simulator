# scenarios/candidates — 候选审核区（不进发布包）

候选是**已提出、尚未批准**的场景：作者认为可以固化，但审核还没给出结论。

- 候选用 catalog profile 的严格度校验（source / teeth / reviewRef 必备），
  区别只在它还没被批准发布；审核闭环与提升事务见 OneDev `pi-workflow-simulator#40`。
- 提升（candidate → catalog）必须是一个事务：字节搬进 `scenarios/catalog/`，
  然后 `npm run catalog:index` 重建索引、`npm run catalog:check` 复核；
  索引构建拒绝时不写，所以坏文档不会把好索引换成空索引。
- 原子写入碎片 `scenarios/candidates/**/*.scenario.json.*.tmp` 由 `.gitignore` 忽略，
  其余字节是作者证据，进 Git。

**不进发布包**：`package.json` 的 `files` 只列 `scenarios/catalog`，本目录不在其中。
