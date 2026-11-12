/**
 * R9 happy path: preflight READY, both lanes pass on the first round, merge, audit.
 *
 * This leg pins the *order* the whole loop depends on: a merge may only happen after
 * both lanes are green, and the combined audit only after the merge.
 */
import assert from "node:assert/strict";
import { defineScenario } from "../../src/preflight/index.ts";
import {
  R9_ARGS,
  assertNoLaunch,
  assertSequence,
  childKey,
  integrationBlock,
  laneOf,
  laneVerdict,
  preflight,
  r9Scenario,
  statusOf,
  workerOutput,
} from "./definition.ts";
import { callOf, taskOf } from "../shared/evidence.ts";

export default defineScenario(
  r9Scenario({
    name: "clean-pass",
    results: [
      childKey("preflight", preflight("READY")),
      childKey("163.worker.r1", workerOutput(1)),
      childKey("163.reviewer.r1", laneVerdict({ verdict: "PASS", preamble: ["## 复核", "凭证与变异反证均成立。"] })),
      childKey("160.worker.r1", workerOutput(1)),
      childKey("160.reviewer.r1", laneVerdict({ verdict: "PASS" })),
      childKey("integrate", integrationBlock("OK")),
      childKey("audit", laneVerdict({ verdict: "PASS" })),
    ],
    checks: {
      "launch-order-is-preflight-lane163-lane160-merge-audit": (context) => {
        assertSequence(
          [
            "preflight@1",
            "163.worker.r1@1",
            "163.reviewer.r1@1",
            "160.worker.r1@1",
            "160.reviewer.r1@1",
            "integrate@1",
            "audit@1",
          ],
          context,
        );
        const merged = callOf(context.calls, "integrate");
        const audited = callOf(context.calls, "audit");
        if (merged.settledAt === null || audited.openedAt <= merged.settledAt) {
          assert.fail("the combined audit must open only after the merge settled");
        }
      },
      "both-lanes-reviewed-pass": (context) => {
        for (const id of ["163", "160"]) {
          const lane = laneOf(context.result, id);
          if (lane.status !== "REVIEWED_PASS") assert.fail("lane " + id + " must be REVIEWED_PASS, saw " + lane.status);
          if (lane.rounds !== 1) assert.fail("lane " + id + " passed on round 1, saw rounds=" + lane.rounds);
          if (lane.verdict !== "PASS") assert.fail("lane " + id + " must report verdict PASS");
        }
        if (statusOf(context.result) !== "DELIVERED") assert.fail("run status must be DELIVERED, saw " + statusOf(context.result));
      },
      "no-oracle-on-a-clean-run": (context) => {
        assertNoLaunch("oracle", context, "a clean run must not convene an oracle");
        for (const id of ["163", "160"]) {
          if (laneOf(context.result, id).oracleUsed) assert.fail("lane " + id + " claims an oracle was used");
        }
      },
      "worker-brief-is-the-ticket-and-the-brief-file": (context) => {
        const task = taskOf(callOf(context.calls, "163.worker.r1"));
        for (const needle of ["LivingMemory#163", R9_ARGS.lanes[0].briefPath, "wayfinder/SKILL.md", R9_ARGS.lanes[0].evidenceDir]) {
          if (!task.includes(needle)) assert.fail("the worker task must carry " + needle);
        }
        if (!task.includes(R9_ARGS.lanes[0].gate)) {
          assert.fail("the worker task must carry this lane's own gate command, not a generic one");
        }
        if (!task.includes("第 1/3 轮")) {
          assert.fail("the worker task must state which round of maxRounds it is");
        }
      },
      "merge-message-carries-the-ticket": (context) => {
        const task = taskOf(callOf(context.calls, "integrate"));
        for (const ticket of ["LivingMemory#163", "LivingMemory#160"]) {
          if (!task.includes(ticket)) assert.fail("the merge command must carry " + ticket + " in its -m message");
        }
      },
      "audit-sees-both-final-review-reports": (context) => {
        const task = taskOf(callOf(context.calls, "audit"));
        for (const name of ["lane-163-review.md", "lane-160-review.md"]) {
          if (!task.includes(name)) assert.fail("the audit task must name " + name);
        }
      },
    },
  }),
);
