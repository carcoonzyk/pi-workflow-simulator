# pi-workflow-simulator

**用同一份原样工作流脚本重放可信事故场景，并依据事件证据判断场景内的具名不变量。**

[English](README.md) · **简体中文**

[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![Node.js ≥ 24](https://img.shields.io/badge/node-%E2%89%A524-339933.svg)](package.json)

## 是什么

pi-workflow-simulator 以一份**未经改写**的 pi-subagents 工作流脚本重放可信事故场景：场景声明外部子运行结果与控制步骤，模拟器通过 Fake Launch 注入这些结果，再依据事件证据判断场景内的具名不变量。它不派发真实子代理、模型、工具或 worktree，也不建立任何网络连接。场景是纯数据 JSON 文档；每次运行都把磁盘上的字节作为不可变快照消费，并写出 ReportV2，记录场景身份、调用轨迹与逐项裁决。`PASS` 只证明该场景声明的不变量，绝不构成真实执行授权。

## 快速开始

```bash
# 校验一个固化场景，不执行模拟
pi-workflow-simulator validate --catalog-id round-loop-gating/loop--stall --cwd /absolute/project --json

# 重放该场景并判断其不变量
pi-workflow-simulator run --catalog-id round-loop-gating/loop--stall --cwd /absolute/project --json
```

`--cwd` 必须显式给出：它指向带有 `.pi/agents` 的项目目录，绝不回退到 shell 当前目录。同一条管线也可以经 Codemode 工具 `validate_workflow_scenario` 与 `simulate_workflow` 调用，或对场景文件执行 `pi-workflow-simulator validate /absolute/scenario.scenario.json --cwd /absolute/project`。

## 裁决与退出码

| 裁决 | 含义 |
| --- | --- |
| `PASS` | 所有具名不变量均成立 |
| `VIOLATION` | 至少一条具名不变量失败 |
| `SIMULATION_ERROR` | 场景、调度或运行器未能产生可信证据 |
| `UNSUPPORTED` | 脚本触达模拟器尚未建模的运行时能力 |

| 退出码 | 结果类别 | 含义 |
| --- | --- | --- |
| 0 | `expectation-matched` | 运行完成且符合场景预期 |
| 1 | `expectation-unmatched` | 运行完成但与预期不符；这仍是一次成功的模拟 |
| 2 | `usage-error`、`preflight-refused` | 什么都没运行：调用不成立，或预检按名拒绝 |
| 3 | `unsupported` | 触达未建模能力；`UNSUPPORTED` 是裁决，不是故障 |
| 4 | `simulation-error`、`report-failed` | 没有可信证据：运行器故障，或报告未能落盘 |

退出码 2 与 4 是工具错误（`isError: true`）；0、1、3 都是成功的工具调用。`VIOLATION` 是一次结果，不是工具故障。

## 文档

- [docs/USAGE.md](docs/USAGE.md) — 场景形状、入口、报告布局、脱敏导出、作者指南与仓库目录树。
- [docs/tool-contract.md](docs/tool-contract.md) — 两个 Codemode 叶的输出与错误契约。
- [docs/decisions/](docs/decisions/) — 架构决策（vendor 与导出面治理）。
- [CONTEXT.md](CONTEXT.md) — 所有页面共用的领域词汇表。

## 硬边界

- 不派发、不联网：源码经子进程、网络与宿主扩展原语扫描，任何命中都会使门禁变红。
- 不静默降级：未建模能力一律落 `UNSUPPORTED`，并带 `{ feature, operation, reason }`。
- PASS 只证明场景内不变量，不授权真实执行，也不替代审查。
- 上游 vendor 字节永不改写；见 [docs/vendor-manifest.md](docs/vendor-manifest.md)。
- 共享必须显式：`pi-workflow-simulator sanitize` 生成可共享副本，并逐项列出删除字段。

## 许可

MIT — 见 [LICENSE](LICENSE)。
