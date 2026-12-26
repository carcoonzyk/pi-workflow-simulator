/**
 * R4 - the closing denominator counts declared lanes instead of the ones that ran
 * (`subagent-workflows#14`, opened by the `#7` wave topology run; corpus D-1, ADR-016).
 */
import type { LedgerIncident } from "../types.ts";
import { WAVE_GATE_DEFECT, WAVE_GATE_FIX, leg } from "./shared.ts";

export const R4: LedgerIncident = {
  id: "r4",
  slug: "wrong-denominator",
  title: "多波收口分母错误：被跳过的 lane 让后续波全不跑",
  corpus: "D-1 / E1（第三方独立验收 `aether-ag-waves` 撞出；ADR-016）",
  sourceIssue: "subagent-workflows#14",
  sourceIssueTitle: "载体 5 收敛：onedev-wave 并 aether-ag-waves + pvault-wave-gate",
  relatedIssues: ["subagent-workflows#7"],
  incident:
    "收口分母取「本波声明的 lane」，而 `passed` 只含真跑过的 lane；prep 打 `MERGED` 的 lane 永不进 `passed`，于是一个跳过就判定本波未收口并 `break`，后续波静默不跑。",
  boundary:
    "`MERGED` / `INTEGRATED` / `LANE_AHEAD` 是 prep 输出里的场景声明；场景证明载体按该声明跳过与计数，不证明任何 Git 事实成立。",
  legs: [
    leg(
      "defect-wrong-denominator",
      "defect",
      "scenarios/r4/defect-wrong-denominator.ts",
      WAVE_GATE_DEFECT,
      "VIOLATION",
      ["wrong-denominator-does-not-block-later-waves"],
    ),
    leg("fix-denominator-excludes-skipped", "fix", "scenarios/r4/fix-denominator-excludes-skipped.ts", WAVE_GATE_FIX, "PASS"),
  ],
};
