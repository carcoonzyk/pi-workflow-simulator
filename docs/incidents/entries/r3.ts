/**
 * R3 - an upstream truncation spends a business review round
 * (`subagent-workflows#20` / corpus B-1, with B-2 as the control).
 */
import type { LedgerIncident } from "../types.ts";
import { PARALLEL_CHAINS_DEFECT, TRUNCATION_FIX, leg } from "./shared.ts";

export const R3: LedgerIncident = {
  id: "r3",
  slug: "truncation-burns-round",
  title: "上游截断被当成票没做对，吃掉业务评审轮次",
  corpus: "B-1 / E1（run `a40febef`，子 run `440-r2` / `440-r3`）",
  sourceIssue: "subagent-workflows#20",
  sourceIssueTitle: "INFRA_RE 缺「上游截断」签名：provider 抖动被当成票没做对，吃掉评审轮次",
  relatedIssues: [],
  incident:
    "两次 provider 截断（`Upstream response was truncated before completion (no finish event)`）不匹配 13 项 `INFRA_RE`，被记成实质 FAIL 并吃掉该票的 `maxReview:3`；同批 `timed out` 却被自动重派，说明缺口是精确的一类。",
  boundary:
    "故障文本是注入的子结果，不是真实 provider 故障；场景只证明分类缺口把环境故障变成业务轮次消耗，不证明代码侧本来是绿的。",
  legs: [
    leg(
      "defect-truncation-burns-round",
      "defect",
      "scenarios/r3/defect-truncation-burns-round.ts",
      PARALLEL_CHAINS_DEFECT,
      "VIOLATION",
      ["infra-failure-does-not-consume-a-business-round"],
    ),
    leg("fix-truncation-is-infra", "fix", "scenarios/r3/fix-truncation-is-infra.ts", TRUNCATION_FIX, "PASS"),
    leg(
      "control-timeout-already-infra",
      "control",
      "scenarios/r3/control-timeout-already-infra.ts",
      PARALLEL_CHAINS_DEFECT,
      "PASS",
    ),
  ],
};
