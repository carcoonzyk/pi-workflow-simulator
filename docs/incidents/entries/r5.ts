/**
 * R5 - an interrupted run keeps what completed, and a workflow with no ledger cannot
 * resume (`subagent-workflows#33` / corpus D-3, INV-9).
 *
 * Both ending mechanisms are covered because they have different projections in the
 * report (`stop` = abort path, `timeout` = the kernel's own timeout shape), and
 * each is paired with the ledger-less target as its targeted negative control.
 */
import type { LedgerIncident } from "../types.ts";
import { R5_LEDGER_TARGET, R5_NO_LEDGER_TARGET, leg } from "./shared.ts";

export const R5: LedgerIncident = {
  id: "r5",
  slug: "interrupted-ledger",
  title: "中断后已完成子项没有结构化账本，续跑无从下手",
  corpus: "D-3 / E1（INV-9；`648e29d` / `69c7c09` 只能靠人读 worktree 找回来）",
  sourceIssue: "subagent-workflows#33",
  sourceIssueTitle:
    "workflow 顶层不该被传 timeoutMs：把「composite async 默认无界」写进 schema 描述 + 外层小于子代理预算时告警 + 超时前软收束与已完成子项可续跑",
  relatedIssues: [],
  incident:
    "外层 `timeoutMs` 静默截断内层，第三票在飞时整轮结束：已完成两票的 commit 没有任何机器可读登记，恢复只能重新发现，且无法证明哪些工作已经完成。",
  boundary:
    "账本是 target 在中断前交给在飞 lane 的结构化声明；场景证明这条声明存在且被携带，不证明真实 commit 存在或真实 session 被续跑。",
  legs: [
    leg("stop-ledger", "capability", "scenarios/r5/stop-ledger.ts", R5_LEDGER_TARGET, "PASS"),
    leg(
      "stop-no-ledger",
      "negative-control",
      "scenarios/r5/stop-no-ledger.ts",
      R5_NO_LEDGER_TARGET,
      "VIOLATION",
      ["continuation-carries-completed-ledger"],
    ),
    leg("timeout-ledger", "capability", "scenarios/r5/timeout-ledger.ts", R5_LEDGER_TARGET, "PASS"),
    leg(
      "timeout-no-ledger",
      "negative-control",
      "scenarios/r5/timeout-no-ledger.ts",
      R5_NO_LEDGER_TARGET,
      "VIOLATION",
      ["continuation-carries-completed-ledger"],
    ),
  ],
};
