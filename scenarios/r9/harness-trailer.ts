/**
 * R9 fidelity leg: the host appends `Output saved to: …` after a child's message.
 *
 * Every agent in this repo has `output:` bound, so the harness appends one trailer line to
 * the string the orchestrator reads. The loop's contract is therefore "the block is the last
 * content of the **child's message**", not "… of the whole returned string".
 *
 * Incident it comes from (LivingMemory run fad0efc9, 2026-11-10): the preflight block was
 * byte-perfect and last in `context.md`, the trailer made `endsWith` false, and the whole run
 * was refused as UNPARSED. This leg pins the tolerance; `block-not-last.ts` pins its limit.
 */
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

const TRAILER = "\nOutput saved to: /absolute/project/.pi/agent/sessions/x/subagent-artifacts/y/context.md (5.7 KB, 68 lines). Read this file if needed.";
const withTrailer = (text: string): string => text + TRAILER;

export default defineScenario(
  r9Scenario({
    name: "harness-trailer",
    results: [
      childKey("preflight", withTrailer(preflight("READY"))),
      childKey("163.worker.r1", withTrailer(workerOutput(1))),
      childKey(
        "163.reviewer.r1",
        withTrailer(
          laneVerdict({
            verdict: "FAIL",
            blockers: ["backend/src/main.rs:64 — 缺「override 未设 ⇒ 拒绝」的定向用例（补一条）"],
          }),
        ),
      ),
      childKey("163.worker.r2", withTrailer(workerOutput(2))),
      childKey("163.reviewer.r2", withTrailer(laneVerdict({ verdict: "PASS" }))),
      childKey("160.worker.r1", withTrailer(workerOutput(1))),
      childKey("160.reviewer.r1", withTrailer(laneVerdict({ verdict: "PASS" }))),
      childKey("integrate", withTrailer(integrationBlock("OK"))),
      childKey("audit", withTrailer(laneVerdict({ verdict: "PASS" }))),
    ],
    checks: {
      "the-harness-trailer-does-not-invalidate-the-block": (context) => {
        if (context.calls.length !== 9) throw new Error("expected the full 9-launch run");
        const lane = laneOf(context.result, "163");
        if (lane.rounds !== 2) throw new Error("the round-1 FAIL must be read as FAIL, saw rounds=" + lane.rounds);
        if (lane.status !== "REVIEWED_PASS") throw new Error("lane 163 must recover on round 2, saw " + lane.status);
        if (statusOf(context.result) !== "DELIVERED") throw new Error("run status must be DELIVERED, saw " + statusOf(context.result));
      },
    },
  }),
);
