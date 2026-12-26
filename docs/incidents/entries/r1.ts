/**
 * R1 - the retry loses its context (`subagent-workflows#21` / corpus C-1).
 *
 * Entry only: `scenarios/r1/definition.ts` owns the args, the result table and the
 * four checks, and `scenarios/fixtures/parallel-chains/SOURCE.md` records the
 * frozen bytes and the authored counterfactual.
 */
import type { LedgerIncident } from "../types.ts";
import { PARALLEL_CHAINS_DEFECT, PARALLEL_CHAINS_FIX_R1, leg } from "./shared.ts";

export const R1: LedgerIncident = {
  id: "r1",
  slug: "retry-loses-context",
  title: "重试丢失上文：复验退化成从零重查",
  corpus: "C-1 / E1+E2（run `475-r2`；其重派 `475-r2-t1` 的「worker 上轮交付」一节为空）",
  sourceIssue: "subagent-workflows#21",
  sourceIssueTitle: "reviewSpec 的重试丢失全部上文：`round && null` 恒假，复验退化成从零重查",
  relatedIssues: ["subagent-workflows#24"],
  incident:
    "`parallel-chains` 的复验 spec 调用 `reviewerTask(t, round && null)`：`round` 是真值，于是 worker 交付恒为 `null`，第二轮 reviewer 收到空的「worker 上轮交付」，只能从零重查；换了 key 却派了同样的活。",
  boundary:
    "断言对象是 target 自己写进 prompt 的文本与它自己返回的报告：不证明任何真实 subagent 跑过、commit 存在或工单真的交付。",
  legs: [
    leg(
      "defect-retry-loses-context",
      "defect",
      "scenarios/r1/defect-retry-loses-context.ts",
      PARALLEL_CHAINS_DEFECT,
      "VIOLATION",
      ["retry-carries-current-worker-output"],
    ),
    leg("fix-retry-carries-context", "fix", "scenarios/r1/fix-retry-carries-context.ts", PARALLEL_CHAINS_FIX_R1, "PASS"),
  ],
};
