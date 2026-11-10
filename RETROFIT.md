# RETROFIT — 升级到本模板标准

把旧脚手架或手工维护的 pi TS 插件对齐到本模板。推荐直接调用
pi-ts-toolkit 的 `ts_extension(action: "retrofit", ...)`（自动识别新旧 manifest、
hash 比对保护你的改动）；本清单供手工操作或理解工具行为。

## 1. package.json 对齐

- `type: "module"`、`engines.node: ">=24"`、`keywords` 含 `pi-package`；
- `exports: {".": "./dist/index.js"}` 与 `pi.extensions: ["./dist"]` 一致；
- `pi.skills: ["./skills"]` 仅当 skills/ 存在且插件有可调用面
  （registerTool / registerCommand）时保留；否则 retrofit 会自动剥离，
  防止悬空声明（#20）；
- `typebox`→改用 `typebox` 且只放 devDependencies；
- `@earendil-works/pi-coding-agent` peer+dev 双落（peer `>=0.99.2 <2.0.0`，
  dev **`^1.0.0`**——基准恒为 1.0，不随宿主回退）；
- 本项目的 devDeps：biome ^1.9、typescript 7.0.2、vitest ^3、@types/node 24.19.2、
  husky ^9、knip ^6、dpdm ^3；宿主 peer 保留模板的兼容下界，开发基准仍为 ^1.0.0。

## 2. registerTool 形态勘误（重要）

旧模板的两参形态已过时。当前基准（pi-coding-agent 1.0.x）为单参：

```ts
api.registerTool({
 name: "my_tool",
 label: "My Tool", // 必填
 description: "…",
 promptSnippet: "…", // 选填
 parameters: Type.Object({ /* … */ }),
 async execute(toolCallId, params, signal, onUpdate, ctx) {
  return { content: [{ type: "text", text: "…" }], details: undefined };
 },
});
```

返回形状必须是 TextResult：`{content:[{type:"text",text}],details}`。

## 3. biome.json

schema 用完整路径 `https://biomejs.dev/schemas/latest/schema.json`
（裸域名会静默失效）。

## 4. Husky v9 pre-commit

```sh
node scripts/check-format.mjs && npm run typecheck
```

`prepare` 脚本用 `"prepare": "husky"`（v9 不再是 husky install）。
本项目只对 toolkit 自有配置面执行 Biome；业务源码、测试与场景由原有 node:test、AST 扫描和双 typecheck 约束，场景与承接源码不做自动重排。pre-commit 使用同一配置检查与双 typecheck，不自动重写或 `git add -A`。

## 5. 门禁阶梯与 CI

scripts 固定为 build / check / test / check:deep / gate / prepare；
`.github/workflows/ci.yml` 跑 `npm run gate`（Node 24）。
本包 `private: true`，不发布；release.yml 已按该边界经原生墓碑删除，不恢复自动发布。

> 双版本类型矩阵（`check:version-matrix`）、隔离运行时冒烟（`check:runtime-smoke`）
> 与出厂即绿（`check:template-scaffold`）目前**只在 pi-ts-toolkit 仓内**，模板不
> 随包分发——它们需要 `scripts/version-probe/*` 探针且每次要拉两个版本的依赖，对下游
> 插件是不成比例的开销。下游插件按各自迁移票的验收方式验证即可；若需自行接入，
> 脚本见 [pi-ts-toolkit `scripts/`](https://example.com/pi-ts-toolkit)。
>
> ⚠️ 模板**不得**携带自己不消费的 devDep：`knip` 会判 unused dependency，使新建插件
> `npm run gate` 出厂即红（[pi-ts-toolkit#25](https://example.com/pi-ts-toolkit/issues/25)
> BLOCKER 1）。加依赖前先确认 `template/src` 真的 import 它。

`knip.json` 保留 files/dependencies/devDependencies/unlisted/unresolved/duplicates；
exports/types/nsExports/nsTypes/enumMembers 不纳入默认报告：场景由 digest 动态装载，
公共契约及内核转发面也不能用静态未使用推导替代运行时入口验证。这不是“无导出缺陷”的证明；
新入口由 package-entry/toolkit 测试实测，动态场景由 27 腿台账与 CLI 对账。

标准 toolkit-guard 保持模板原字节，不参与本项目的 noUncheckedIndexedAccess 编译；
`test/guards/toolkit-guard-integrity.test.ts` 在项目 gate 中同时校验固化 sha256 与 manifest，
因此篡改不必等到单独的 ts_extension verify 才被发现。

## 6. Manifest 与安全语义

- 新 manifest：`.pi-ts-toolkit-manifest.json`，判别键 `"toolkit": "pi-ts-toolkit"`；
- 发现旧 `.pi-extension-toolkit-manifest.json` 时按其 files hash 作为
  用户改动基线升级，旧文件原样保留只读归档；
- 你改过的文件（当前 hash ≠ 记录 hash）默认跳过并报告 conflict；
  确认覆盖时传 `force:true`——先备份到 `.pi-ts-toolkit-backup-<ts>/` 再写；
- 你删除的模板文件进墓碑（manifest `tombs` 字段），后续升级一律不复活；
  手工重建同名文件即自动出清（#16/#20）。

### ⚠️ 手工改 manifest 的 `files[].hash` 会摧毁 retrofit 的覆盖保护

retrofit 判「基线一致（pristine）」的**唯一**证据就是 manifest 里那行 hash。一旦你把它
刷成**当前磁盘内容**（例如为了让 verify 不再报 files-hash 漂移），pristine 就再也不代表
「你没改过」——非 dryRun 的 retrofit 会拿模板骨架**覆盖你的真实源码**（实测：gate 脚本被毁、
devDependency 消失、import 指向不存在的文件）。

因为「真基线 hash」与「刷新后的内容 hash」在本地信息下不可区分，工具无法事后识别，
所以刷新必须是**显式操作**：

- 要重锚基线，传 `refreshBaseline:true` —— 把跟踪集对齐到磁盘当前内容，并在 manifest 盖
  `baselineRefreshedAt`。它**零模板写入**、不会纳管你随手放的文件；
- 此后受保护文件**须 `force:true`** 才覆盖（force 仍先备份到 `.pi-ts-toolkit-backup-<ts>/`）；
- 若 manifest 尚未带该字段，但 retrofit 报告出现「**基线未自证**」告警（你刷新过 hash），
  请改用 `refreshBaseline:true` 重锚，或显式 `force:true`；
- 该字段由 retrofit 粘性保留（后续升级不会惄惄摘除闸门）。
