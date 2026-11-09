/**
 * R2 - an undelivered ticket counted as passed (`subagent-workflows#22` / corpus A-2).
 *
 * The control leg is part of the incident's evidence, not an afterthought: without
 * it, a gate that refuses everything would satisfy the fix leg just as well.
 */
import type { LedgerIncident } from "../types.ts";
import { PARALLEL_CHAINS_DEFECT, PARALLEL_CHAINS_FIX_R2, leg } from "./shared.ts";

export const R2: LedgerIncident = {
  id: "r2",
  slug: "undelivered-counted-as-passed",
  title: "零交付假绿灯：文本 PASS 压过 `ticket_delivered: false`",
  corpus: "A-2 / E1（run `a40febef`）",
  sourceIssue: "subagent-workflows#22",
  sourceIssueTitle: "isPass 只看文本 VERDICT ⇒「PASS 但零交付」记成通过；集成尾段缺零提交前置检查",
  relatedIssues: ["subagent-workflows#23", "subagent-workflows#26"],
  incident:
    "reviewer 自己写下 `ticket_delivered: false` 与 0 行 `git diff main..lane`，却输出 `VERDICT: PASS`；载体只读文本裁决，把该票记 `stage: \"pass\"` 并计入 `summary.passed`。",
  boundary:
    "`ticket_delivered: false` 是场景提供的结构化声明，不是 Git 事实；本场景只证明载体是否采纳这条声明，不证明任何票真的没落地。",
  legs: [
    leg(
      "defect-undelivered-counted-as-passed",
      "defect",
      "scenarios/r2/defect-undelivered-counted-as-passed.ts",
      PARALLEL_CHAINS_DEFECT,
      "VIOLATION",
      ["undelivered-not-counted-as-passed"],
    ),
    leg("fix-undelivered-not-counted", "fix", "scenarios/r2/fix-undelivered-not-counted.ts", PARALLEL_CHAINS_FIX_R2, "PASS"),
    leg(
      "control-delivered-still-passes",
      "control",
      "scenarios/r2/control-delivered-still-passes.ts",
      PARALLEL_CHAINS_FIX_R2,
      "PASS",
    ),
  ],
};
