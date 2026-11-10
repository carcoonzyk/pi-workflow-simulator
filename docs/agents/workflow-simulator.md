# workflow-simulator — Agent 操作手册（L3 懒加载）

> 本手册供 agent 在需要深入操作本插件时阅读。平台概览见 [README](../../README.md)。
> 本包没有随包技能；完整使用边界见 [USAGE](../USAGE.md)。

## 能力总览

| 工具 | 触发场景 | 关键参数 |
| --- | --- | --- |
| simulate_workflow | 原样脚本 + 明确场景的 Fake Launch 模拟 | `scenario`：绝对路径；可选 `context.cwd` |

## 操作指引

### 验证插件健康

```bash
cd <项目目录>
npm run gate   # build → check → test → check:deep 全绿即健康
```

`npm run build` 先于测试，确保原生 node:test 的构建入口探针与 Vitest toolkit-guard 都检查最新 dist。
守卫验证 dist 可加载、pi.extensions 与 exports 一致，以及工具参数顶层为 object。

## 约定

- 真实注册面留在 `src/extension/`，`src/index.ts` 只转发扩展和公共契约；
- `tsconfig.build.json` 使用 `rewriteRelativeImportExtensions`，只改构建输出，不改写承接源码；
- 模板自有 `test/toolkit-guard.test.ts` 不进项目的 `noUncheckedIndexedAccess` 编译范围，保持模板字节，由 Vitest 检查运行语义，node:test 与 ts_extension 分别校验字节和 manifest；
- 新工具遵循单参 `registerTool({name,label,description,promptSnippet?,parameters,execute})`，
  `label` 必填，返回 TextResult 形状；
- 机密走环境变量，不写入任何文件。

## 故障排查

| 症状 | 处置 |
| --- | --- |
| 加载后工具不出现 | 检查 `package.json` 的 `pi.extensions` 与 `exports` 是否一致；`npm run build` 是否产出了 dist |
| gate 红 | 先看 build/check/test/check:deep 的具体失败；模拟判定与报告文件不是门禁成功的替代品 |
