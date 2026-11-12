/**
 * R9 lesson: a **read-only** stage must not be able to wedge the pipeline.
 *
 * Measured (LivingMemory run 0997519f): the scout read "both lanes share a base" as "both lane
 * HEADs must be equal", saw `45bfbcd != e55c0fd`, and answered `STATE: BLOCKED` - a judgement
 * call, not a fact about safety. The run died before any writer started, on a tree that was
 * clean and correct. Preflight is evidence; the write-safety checks live downstream (each lane
 * opens with `git status`; the merge stage re-verifies all trees and reads every verdict).
 */
import assert from "node:assert/strict";
import { defineScenario } from "../../src/preflight/index.ts";
import {
  childKey,
  integrationBlock,
  laneOf,
  laneVerdict,
  preflight,
  r9Scenario,
  statusOf,
  workerOutput,
} from "./definition.ts";
import { reportOf } from "../shared/evidence.ts";

export default defineScenario(
  r9Scenario({
    name: "preflight-blocked-does-not-wedge",
    results: [
      childKey("preflight", preflight("BLOCKED", "两 Lane HEAD 不相同（45bfbcd != e55c0fd）；其余项全绿")),
      childKey("163.worker.r1", workerOutput(1)),
      childKey("163.reviewer.r1", laneVerdict({ verdict: "PASS" })),
      childKey("160.worker.r1", workerOutput(1)),
      childKey("160.reviewer.r1", laneVerdict({ verdict: "PASS" })),
      childKey("integrate", integrationBlock("OK")),
      childKey("audit", laneVerdict({ verdict: "PASS" })),
    ],
    checks: {
      "a-blocked-read-only-preflight-still-dispatches-the-lanes": (context) => {
        const report = reportOf(context.result)["preflight"] as { readonly state?: unknown; readonly advisory?: unknown } | undefined;
        if (report?.state !== "BLOCKED") assert.fail("the preflight verdict must be recorded verbatim, saw " + String(report?.state));
        if (report?.advisory !== true) assert.fail("report.preflight.advisory must be true");
        if (context.calls.length !== 7) assert.fail("all seven launches must happen behind an advisory preflight, saw " + context.calls.length);
        if (laneOf(context.result, "163").status !== "REVIEWED_PASS") assert.fail("lane 163 must run");
        if (statusOf(context.result) !== "DELIVERED") assert.fail("run status must be DELIVERED, saw " + statusOf(context.result));
      },
    },
  }),
);
