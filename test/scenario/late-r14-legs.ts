/**
 * The two late R14 legs back-filled from main 17b8cd0 (pi-workflow-simulator#76).
 *
 * The hard cutover (#68) deleted scenarios/r14-wayfinder-loop, but main had grown two
 * more r14 legs on top of the five C0 froze (#71): a559-clean-pass and a563-clean-pass.
 * They were the last authored assets on main with no catalog counterpart, so a merge of
 * main would have dropped their criteria with nothing machine-checkable noticing - the
 * same silent-loss class as the two late R15 legs (#75).
 *
 * Both legs were **authored at the pinned digest**: git log --diff-filter=A names
 * 17b8cd0 for each of them, that commit's r14/definition.ts already pinned
 * b6087b14ed69448ad6ed888f8ec631b323d2b1cf6d75fc9aaa0fe90c3c5e1191 (the digest the
 * published catalog asset holds today), and git diff 17b8cd0 72ef780~1 -- <leg>.ts is
 * empty, so the authoring bytes are the pinned bytes: no re-anchor record is needed.
 *
 * The table below is the frozen statement of what the retired module said: the ARGS
 * literal verbatim, the results table verbatim, the authored assertion names, and the
 * contains needles of the two text checks. Those needles are the modules' own
 * for (const needle of [...]) lists, evaluated once against the 17b8cd0 bytes
 * (LANE/G1..G4 are constants in those modules, so they are resolved here rather than
 * left as identifiers).
 *
 * One TS assertion becomes two JSON checks only where it asserted two facts:
 * lane-ends-pass (status **and** rounds === 0) is published as lane-ends-pass plus
 * lane-ends-pass/rounds, the same split the R9-R13 and R14/R15 carriers use.
 */

/** One published JSON check, in the shape the carrier spells it. */
export interface LateR14Check {
  readonly name: string;
  readonly predicate: string;
  readonly with: Record<string, unknown>;
}

/** One replayed dispatch result, in the shape the carrier spells it. */
export interface LateR14Result {
  readonly when: { readonly key: string };
  readonly return: Record<string, unknown>;
}

/** One late R14 leg: the carrier it became plus the authored leg it must reproduce. */
export interface LateR14Leg {
  readonly carrier: string;
  /** Package-root-relative POSIX path of the carrier document. */
  readonly document: string;
  /** The Aether ticket the leg replays. */
  readonly ticket: string;
  /** Where the authored bytes were read from (the module itself is retired). */
  readonly tsSource: string;
  readonly workKey: string;
  readonly reviewKey: string;
  /** The ARGS literal of the authored leg, verbatim. */
  readonly args: Record<string, unknown>;
  /** The results table of the authored leg, verbatim. */
  readonly results: readonly LateR14Result[];
  /** The checks the published carrier must declare, one per authored assertion (or aspect). */
  readonly checks: readonly LateR14Check[];
  /** The authored assertion names, in authored order: the left-hand side of the mapping. */
  readonly tsAssertions: readonly string[];
  /** The check whose needle list the mutation witness extends. */
  readonly briefCheck: string;
  readonly statusCheck: string;
}

export const A559: LateR14Leg = {
  "carrier": "wayfinder-a559",
  "document": "scenarios/catalog/workflow-verdict-routing/wayfinder-a559.scenario.json",
  "ticket": "Aether#559",
  "tsSource": "main 17b8cd0:scenarios/r14-wayfinder-loop/a559-clean-pass.ts",
  "workKey": "work-G0-pgclean-w2d-a559-v1-R0",
  "reviewKey": "review-G0-pgclean-w2d-a559-v1-R0",
  "args": {
    "runTag": "pgclean-w2d-a559-v1",
    "session": {
      "repoCwd": "/absolute/project/Workspace/gitea/github/AI/API/Aether",
      "integrationBranch": "local",
      "retries": 1,
      "reviewRounds": 2,
      "evidenceRoot": "/mnt/tmp/tmp/a559"
    },
    "lanes": [
      {
        "key": "G0",
        "ref": "Aether#559",
        "cwd": "/mnt/tmp/lanes/aether-559",
        "gateCmds": [
          "bash scripts/test.sh -- test -p aether-gateway --lib storage_purge",
          "cd frontend && npm run type-check",
          "cd frontend && npm run test:run -- src/views/admin/storage-cleanup",
          "bash scripts/guards/file_size_budget_guard.sh --check"
        ],
        "reviewCmds": [
          {
            "cmd": "bash scripts/test.sh -- test -p aether-gateway --lib storage_purge -- --nocapture",
            "timeout": 900
          },
          {
            "cmd": "cd frontend && npm run test:run -- src/views/admin/storage-cleanup",
            "timeout": 600
          },
          {
            "cmd": "bash scripts/guards/file_size_budget_guard.sh --check",
            "timeout": 300
          }
        ],
        "reviewChecks": [
          "只清观测域：users 行与个人信息不变、财务域全列 digest 不变（真查库断言）",
          "二次确认令牌：缺/过期/复用 ⇒ 4xx 且零删除（请求前后行数+digest 不变）",
          "复用统一任务底座：执行消费不可变预览，跨自动/手动不双持租约（fence 单调）",
          "越权 403 + 零副作用；只读面 admin:system:read / 执行面 admin:system:admin",
          "前端确认文案的条数/字节来自预览快照（不是重算）；确认前零请求",
          "未抹除个人资料、未改 #548/#554 不变量；test_ledger 按实测重签"
        ],
        "workerBriefExtra": "先读 Aether#559 正文全文 + 父票 #537 + #531（注销用户保留个人信息）/#533（删除边界）决议 + #552/#554/#555 的收口评论。\n后端过滤词钉死 storage_purge（`-p aether-gateway --lib storage_purge`）；前端测试落 frontend/src/views/admin/storage-cleanup/__tests__/。\n核心约束（一条都不能破）：\n  · **只清观测域**（原始/压缩 Body、Headers、HTTP 审计、路由观测）；**个人信息必须保留**（users 行、稳定 user_id 供审计筛选）；财务/钱包/支付/结算/安全审计**逐行不变**。\n  · **复用同一统一任务底座**（#554 的 preview → lease → cursor 语义），禁第二套引擎；执行必须消费不可变预览。\n  · **高危二次确认**：一次性、限时的确认令牌（服务端校验）；缺令牌 / 过期 / 复用 ⇒ 4xx 且**零删除**（请求前后全表行数与 digest 不变，真查库）。\n  · 权限：只读面 admin:system:read；执行面 admin:system:admin，逐次后端校验；越权 ⇒ 403 + 零副作用。\n  · 并发：与自动/手动任务共享租约，不得双持（fence 单调），被接管者写入失败；中断后重启不重删、不跳批。\n前端：在 #555 的页面骨架上加「注销用户批量观测清理」卡片（新模块 <300 行）：只读列出候选注销用户（user_id、观测域字节、最后活动）、预览、二次确认、执行、进度结果；确认文案必须显示将影响的条数与逻辑字节（来自预览快照，不得重算）。\n**禁止**：彻底抹除个人资料；改 #548 租约/游标/预览不变量；改 #554 灰度闸语义；物理回收（#563 已交付，仅 Runbook）。\n尺寸：新文件 <500 行（前端 <300 基准）；被改文件不得超 frozen；file_size 三台账只许同次单调核销；新增 Rust 测试按实测重签 test_ledger.env。\n证据落 /mnt/tmp/tmp/a559/gate/（五件套）；收尾在 Aether#559 留 OneDev 评论（命令原文 + rc + 关键输出行 + 生产入口 + 红/绿断言 + diffstat 与 wc -l + 残余风险）。\n把本轮真实 args 写进 .pi/workflows/aether-528-pgclean/559.args.json。"
      }
    ]
  },
  "results": [
    {
      "when": {
        "key": "work-G0-pgclean-w2d-a559-v1-R0"
      },
      "return": {
        "ok": true,
        "output": "批量观测清理与确认令牌完成。",
        "runId": "run-559-w0",
        "outputReference": "/mnt/tmp/tmp/a559/G0/reports/work-round-0.md"
      }
    },
    {
      "when": {
        "key": "review-G0-pgclean-w2d-a559-v1-R0"
      },
      "return": {
        "ok": true,
        "output": "VERDICT: PASS\nCONTRADICTION: no",
        "runId": "run-559-r0",
        "outputReference": "/mnt/tmp/tmp/a559/G0/reports/review-round-0.md"
      }
    }
  ],
  "checks": [
    {
      "name": "a559-launches-worker-then-reviewer",
      "predicate": "launch.sequence@1",
      "with": {
        "expected": [
          {
            "key": "work-G0-pgclean-w2d-a559-v1-R0",
            "occurrence": 1
          },
          {
            "key": "review-G0-pgclean-w2d-a559-v1-R0",
            "occurrence": 1
          }
        ]
      }
    },
    {
      "name": "brief-pins-the-four-gates-and-the-danger-boundaries",
      "predicate": "launch.text@1",
      "with": {
        "selector": {
          "key": "work-G0-pgclean-w2d-a559-v1-R0",
          "occurrence": 1
        },
        "source": "task",
        "contains": [
          "Aether#559",
          "/mnt/tmp/lanes/aether-559",
          "bash scripts/test.sh -- test -p aether-gateway --lib storage_purge",
          "cd frontend && npm run type-check",
          "cd frontend && npm run test:run -- src/views/admin/storage-cleanup",
          "bash scripts/guards/file_size_budget_guard.sh --check",
          "storage_purge",
          "个人信息必须保留",
          "一次性",
          "digest",
          "fence",
          "#531",
          "#533"
        ]
      }
    },
    {
      "name": "reviewer-gets-the-rejection-and-digest-clauses",
      "predicate": "launch.text@1",
      "with": {
        "selector": {
          "key": "review-G0-pgclean-w2d-a559-v1-R0",
          "occurrence": 1
        },
        "source": "task",
        "contains": [
          "bash scripts/test.sh -- test -p aether-gateway --lib storage_purge -- --nocapture",
          "cd frontend && npm run test:run -- src/views/admin/storage-cleanup",
          "bash scripts/guards/file_size_budget_guard.sh --check",
          "digest",
          "零删除",
          "fence",
          "预览快照"
        ]
      }
    },
    {
      "name": "every-dispatch-is-well-shaped",
      "predicate": "dispatch.shape@1",
      "with": {
        "task": "non-empty-string",
        "forbidParams": [
          "model"
        ]
      }
    },
    {
      "name": "lane-ends-pass",
      "predicate": "result.field@1",
      "with": {
        "path": "/results/0/status",
        "op": "equals",
        "expected": "PASS"
      }
    },
    {
      "name": "lane-ends-pass/rounds",
      "predicate": "result.field@1",
      "with": {
        "path": "/results/0/rounds",
        "op": "equals",
        "expected": 0
      }
    }
  ],
  "tsAssertions": [
    "a559-launches-worker-then-reviewer",
    "brief-pins-the-four-gates-and-the-danger-boundaries",
    "reviewer-gets-the-rejection-and-digest-clauses",
    "every-dispatch-is-well-shaped",
    "lane-ends-pass"
  ],
  "briefCheck": "brief-pins-the-four-gates-and-the-danger-boundaries",
  "statusCheck": "lane-ends-pass"
};

export const A563: LateR14Leg = {
  "carrier": "wayfinder-a563",
  "document": "scenarios/catalog/workflow-verdict-routing/wayfinder-a563.scenario.json",
  "ticket": "Aether#563",
  "tsSource": "main 17b8cd0:scenarios/r14-wayfinder-loop/a563-clean-pass.ts",
  "workKey": "work-F0-pgclean-w3c-a563-v1-R0",
  "reviewKey": "review-F0-pgclean-w3c-a563-v1-R0",
  "args": {
    "runTag": "pgclean-w3c-a563-v1",
    "session": {
      "repoCwd": "/absolute/project/Workspace/gitea/github/AI/API/Aether",
      "integrationBranch": "local",
      "retries": 1,
      "reviewRounds": 2,
      "evidenceRoot": "/mnt/tmp/tmp/a563"
    },
    "lanes": [
      {
        "key": "F0",
        "ref": "Aether#563",
        "cwd": "/mnt/tmp/lanes/aether-563",
        "gateCmds": [
          "bash scripts/test.sh -- test -p aether-gateway --lib storage_reclaim",
          "bash scripts/guards/file_size_budget_guard.sh --check"
        ],
        "reviewCmds": [
          {
            "cmd": "bash scripts/test.sh -- test -p aether-gateway --lib storage_reclaim -- --nocapture",
            "timeout": 900
          },
          {
            "cmd": "bash scripts/guards/file_size_budget_guard.sh --check",
            "timeout": 300
          }
        ],
        "reviewChecks": [
          "安全不变量有牙：往生产路径注入 pg_repack ⇒ census 点名红；演练/文档域不被误伤",
          "A/B 演练数字自洽：前后 pg_total_relation_size（表/TOAST/索引）、pg_database_size、文件系统、WAL 增量、锁等待、临时空间、耗时；逻辑删除量与物理释放分账",
          "失败注入三例（kill / 锁冲突 / 空间不足）都有恢复路径与实测证据",
          "Runbook 可被另一工程师照做：前置检查、执行、二次确认、回滚、验收指标、生产需单独授权",
          "未碰生产库、未自动安装到生产镜像、未把 pg_repack 写进生产代码路径；上游事实有官方来源引用"
        ],
        "workerBriefExtra": "先读 Aether#563 正文全文 + 父票 #539 + 人类授权评论 9355（隔离环境可做 pg_repack 受控 A/B；生产写操作与自动执行仍禁止）+ #532 决议。\n**上游事实必须自己复核并引用官方来源**（宿主初检只作线索，不作依据）：pg_repack 1.5.1+ 支持 PostgreSQL 17、当前最新 1.5.3；1.5.3 把全表 repack 的目标表锁从 ACCESS SHARE 改为 SHARE UPDATE EXCLUSIVE（会与长事务/DDL 冲突）；--only-indexes 失败会自动清理临时索引；Debian 包 postgresql-17-repack / RHEL pg_repack_17。把复核到的文档 URL 与关键原文写进报告。\n测试过滤词钉死 storage_reclaim：新测试必须命中 `-p aether-gateway --lib storage_reclaim`。\n本票三件事：\n  (1) **可判定的安全不变量（代码面）**：加一条 census 判据 —— pg_repack 只允许出现在「演练脚本 / 文档 / 测试」域，**绝不允许**出现在生产启动、定时任务、清理执行路径里（否则等于自动执行物理回收）。这条要有正向白名单与反向注入负控（往生产路径注入一行 pg_repack ⇒ 点名红）。\n  (2) **受控 A/B 演练**（隔离库 + 专用测试镜像变体，不得静默改默认门禁镜像）：VACUUM ANALYZE（只复用）vs pg_repack（真缩盘）；前后记录 pg_total_relation_size（表/TOAST/索引）、pg_database_size、文件系统占用、WAL 增量、锁等待采样、额外临时空间、耗时；失败注入三例（中途 kill / 锁冲突 / 空间不足）与恢复路径。证据与报告落 /mnt/tmp/tmp/a563/drill/。\n  (3) **Runbook**：前置检查（备份、低峰窗口、空间预检、锁/WAL 预算）、执行步骤、二次确认、失败回滚、验收指标、以及「生产手动触发需单独授权」的明文要求；另给**逻辑删除量 vs 物理释放**的实测方法与报告口径（复用 #536/#549 的 logical_bytes / PhysicalRelease::NotMeasured）。\n禁止：生产库任何写操作；自动安装扩展到生产镜像；把 pg_repack 写进生产代码路径；VACUUM FULL 自动化；改 #548 租约/游标/预览与 #554 灰度闸语义。\n尺寸：新文件 <500 行；被改文件不得超 frozen；新增 Rust 测试按实测重签 test_ledger.env。\n证据落 /mnt/tmp/tmp/a563/gate/（五件套）；收尾在 Aether#563 留 OneDev 评论（命令原文 + rc + 关键输出行 + 演练前后实测数字 + 失败注入结果 + 上游文档引用 + 残余风险）。\n把本轮真实 args 写进 .pi/workflows/aether-528-pgclean/563.args.json。"
      }
    ]
  },
  "results": [
    {
      "when": {
        "key": "work-F0-pgclean-w3c-a563-v1-R0"
      },
      "return": {
        "ok": true,
        "output": "演练与 Runbook 完成。",
        "runId": "run-563-w0",
        "outputReference": "/mnt/tmp/tmp/a563/F0/reports/work-round-0.md"
      }
    },
    {
      "when": {
        "key": "review-F0-pgclean-w3c-a563-v1-R0"
      },
      "return": {
        "ok": true,
        "output": "VERDICT: PASS\nCONTRADICTION: no",
        "runId": "run-563-r0",
        "outputReference": "/mnt/tmp/tmp/a563/F0/reports/review-round-0.md"
      }
    }
  ],
  "checks": [
    {
      "name": "a563-launches-worker-then-reviewer",
      "predicate": "launch.sequence@1",
      "with": {
        "expected": [
          {
            "key": "work-F0-pgclean-w3c-a563-v1-R0",
            "occurrence": 1
          },
          {
            "key": "review-F0-pgclean-w3c-a563-v1-R0",
            "occurrence": 1
          }
        ]
      }
    },
    {
      "name": "brief-pins-the-safety-invariant-and-the-measurement-list",
      "predicate": "launch.text@1",
      "with": {
        "selector": {
          "key": "work-F0-pgclean-w3c-a563-v1-R0",
          "occurrence": 1
        },
        "source": "task",
        "contains": [
          "Aether#563",
          "/mnt/tmp/lanes/aether-563",
          "bash scripts/test.sh -- test -p aether-gateway --lib storage_reclaim",
          "bash scripts/guards/file_size_budget_guard.sh --check",
          "storage_reclaim",
          "pg_repack",
          "VACUUM ANALYZE",
          "pg_total_relation_size",
          "WAL",
          "锁等待",
          "失败注入",
          "Runbook",
          "9355"
        ]
      }
    },
    {
      "name": "reviewer-gets-the-safety-and-accounting-clauses",
      "predicate": "launch.text@1",
      "with": {
        "selector": {
          "key": "review-F0-pgclean-w3c-a563-v1-R0",
          "occurrence": 1
        },
        "source": "task",
        "contains": [
          "bash scripts/test.sh -- test -p aether-gateway --lib storage_reclaim -- --nocapture",
          "bash scripts/guards/file_size_budget_guard.sh --check",
          "pg_repack",
          "分账",
          "失败注入",
          "Runbook"
        ]
      }
    },
    {
      "name": "every-dispatch-is-well-shaped",
      "predicate": "dispatch.shape@1",
      "with": {
        "task": "non-empty-string",
        "forbidParams": [
          "model"
        ]
      }
    },
    {
      "name": "lane-ends-pass",
      "predicate": "result.field@1",
      "with": {
        "path": "/results/0/status",
        "op": "equals",
        "expected": "PASS"
      }
    },
    {
      "name": "lane-ends-pass/rounds",
      "predicate": "result.field@1",
      "with": {
        "path": "/results/0/rounds",
        "op": "equals",
        "expected": 0
      }
    }
  ],
  "tsAssertions": [
    "a563-launches-worker-then-reviewer",
    "brief-pins-the-safety-invariant-and-the-measurement-list",
    "reviewer-gets-the-safety-and-accounting-clauses",
    "every-dispatch-is-well-shaped",
    "lane-ends-pass"
  ],
  "briefCheck": "brief-pins-the-safety-invariant-and-the-measurement-list",
  "statusCheck": "lane-ends-pass"
};

/** Both late R14 legs, in ticket order. */
export const LATE_R14_LEGS: readonly LateR14Leg[] = [A559, A563];
