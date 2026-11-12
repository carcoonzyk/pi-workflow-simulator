/**
 * R9 advisory preflight: a read-only scout that answers in prose but forgets the block must
 * not be able to wedge the whole run.
 *
 * Measured: the same preflight prompt produced a block in one run and none in the next. A
 * read-only gate whose only signal is that block turns a compliant-reporting coin flip into a
 * total outage, while the real write-safety checks already live downstream (each lane opens
 * with `git status`; the merge stage re-checks all trees and reads every verdict).
 */
import { defineScenario } from "../../src/preflight/index.ts";
import {
  childKey,
  integrationBlock,
  laneOf,
  laneVerdict,
  r9Scenario,
  statusOf,
  workerOutput,
} from "./definition.ts";
import { reportOf } from "../shared/evidence.ts";

export default defineScenario(
  r9Scenario({
    name: "preflight-unparsed-proceeds",
    results: [
      childKey(
        "preflight",
        "## 预检\n\n三条工作树 porcelain 全空、分支正确、共同基线 560ed4f；snapdb 在跑、instance.env 在位、LM_P5_THAW 未设。\n\n结论：可以开工。",
      ),
      childKey("163.worker.r1", workerOutput(1)),
      childKey("163.reviewer.r1", laneVerdict({ verdict: "PASS" })),
      childKey("160.worker.r1", workerOutput(1)),
      childKey("160.reviewer.r1", laneVerdict({ verdict: "PASS" })),
      childKey("integrate", integrationBlock("OK")),
      childKey("audit", laneVerdict({ verdict: "PASS" })),
    ],
    checks: {
      "an-unparsed-read-only-preflight-is-advisory-not-fatal": (context) => {
        const preflightReport = reportOf(context.result)["preflight"] as { readonly ok?: unknown; readonly state?: unknown; readonly advisory?: unknown } | undefined;
        if (preflightReport?.state !== "ADVISORY_UNPARSED") throw new Error("report.preflight.state must be ADVISORY_UNPARSED, saw " + String(preflightReport?.state));
        if (preflightReport?.advisory !== true) throw new Error("report.preflight.advisory must be true");
        if (laneOf(context.result, "163").status !== "REVIEWED_PASS") throw new Error("the lanes must still run behind an advisory preflight");
        if (statusOf(context.result) !== "DELIVERED") throw new Error("run status must be DELIVERED, saw " + statusOf(context.result));
      },
    },
  }),
);
