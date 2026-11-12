/**
 * R9 second accepted form: the reviewer's **native** YAML frontmatter, no fenced block.
 *
 * Real runs (LivingMemory 5fc47f30 / faf24f4d) produced 6/6 reviewer reports and 2/2 scouts
 * with this frontmatter and **zero** fenced blocks, despite the prompt asking three times.
 * A loop whose only contract is a prompt-level block burns a whole construction round per
 * miss; this leg pins that the native form is read, in both directions (FAIL then PASS).
 */
import { defineScenario } from "../../src/preflight/index.ts";
import {
  childKey,
  frontmatterVerdict,
  integrationBlock,
  laneOf,
  laneVerdict,
  preflight,
  r9Scenario,
  statusOf,
  workerOutput,
} from "./definition.ts";

export default defineScenario(
  r9Scenario({
    name: "verdict-frontmatter",
    results: [
      childKey("preflight", preflight("READY")),
      childKey("163.worker.r1", workerOutput(1)),
      childKey(
        "163.reviewer.r1",
        frontmatterVerdict({
          verdict: "FAIL",
          blockersCount: 2,
          body: ["# 复核", "", "VERDICT: FAIL", "", "阻断：① 缺 fail-closed 反向用例；② 降级状态不可查询。"],
        }),
      ),
      childKey("163.worker.r2", workerOutput(2)),
      childKey("163.reviewer.r2", frontmatterVerdict({ verdict: "PASS", blockersCount: 0, body: ["# 复核", "", "VERDICT: PASS", "", "两条阻断均已收口。"] })),
      childKey("160.worker.r1", workerOutput(1)),
      childKey("160.reviewer.r1", frontmatterVerdict({ verdict: "PASS", blockersCount: 0 })),
      childKey("integrate", integrationBlock("OK")),
      childKey("audit", laneVerdict({ verdict: "PASS" })),
    ],
    checks: {
      "the-native-frontmatter-decides-the-lane": (context) => {
        const lane = laneOf(context.result, "163");
        if (lane.history.length !== 2) throw new Error("lane 163 must record two rounds, saw " + lane.history.length);
        if (lane.history[0]?.verdict !== "FAIL") throw new Error("frontmatter verdict: FAIL must decide round 1, saw " + String(lane.history[0]?.verdict));
        if (lane.history[1]?.verdict !== "PASS") throw new Error("frontmatter verdict: PASS must decide round 2, saw " + String(lane.history[1]?.verdict));
        if (lane.status !== "REVIEWED_PASS") throw new Error("lane 163 must be REVIEWED_PASS, saw " + lane.status);
        if (lane.rounds !== 2) throw new Error("the FAIL must send the lane back for exactly one round, saw rounds=" + lane.rounds);
        if (statusOf(context.result) !== "DELIVERED") throw new Error("run status must be DELIVERED, saw " + statusOf(context.result));
      },
    },
  }),
);
