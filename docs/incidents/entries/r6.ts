/**
 * R6 - the scenario declares who writes where, and a same-cwd write overlap is caught
 * precisely (`subagent-workflows#25` / corpus A-4 and E-1).
 *
 * Three control legs, each closing a different false positive: different worktrees,
 * a declared reader, and a legal serialization in one worktree.
 */
import type { LedgerIncident } from "../types.ts";
import { R6_CONCURRENT_TARGET, R6_SERIAL_TARGET, leg } from "./shared.ts";

export const R6: LedgerIncident = {
  id: "r6",
  slug: "same-cwd-write-overlap",
  title: "同一 worktree 的并发写者只是文档约定；只读 lane 进写者槽",
  corpus: "A-4 / E-1（`#25` 的只读 lane 形态缺口与同 worktree 双写者）",
  sourceIssue: "subagent-workflows#25",
  sourceIssueTitle:
    "载体形状缺口：pipeline-lanes 无「只读 lane」形态 ⇒ 只读复核被派成写者并在集成分支留下未还原探针",
  relatedIssues: ["subagent-workflows#26"],
  incident:
    "「同一 worktree 并发写者 ≤ 1」只在文档里；`pipeline-lanes` 把只读复核以 `agent: \"worker\"` 派进写者槽，在集成分支留下未还原探针，而它自己报 `git status --porcelain` 0 行。",
  boundary:
    "`cwd` 与写路径都是场景写在 launch params 里的声明；写区间是内核自己的单调事件号，不是墙钟、也不读文件系统。场景不证明任何文件真的被写过。",
  legs: [
    leg(
      "same-cwd-overlap",
      "defect",
      "scenarios/r6/same-cwd-overlap.ts",
      R6_CONCURRENT_TARGET,
      "VIOLATION",
      ["same-cwd-write-intervals-must-not-overlap"],
    ),
    leg("different-cwd", "control", "scenarios/r6/different-cwd.ts", R6_CONCURRENT_TARGET, "PASS"),
    leg("read-only-overlap", "control", "scenarios/r6/read-only-overlap.ts", R6_CONCURRENT_TARGET, "PASS"),
    leg("serial-same-cwd", "control", "scenarios/r6/serial-same-cwd.ts", R6_SERIAL_TARGET, "PASS"),
  ],
};
