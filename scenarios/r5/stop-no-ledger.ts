/**
 * R5 targeted negative control (stop): the same completed-lane/pending-lane
 * evidence, but the target keeps no ledger of the finished work. Exactly one check
 * red - `continuation-carries-completed-ledger` - so the verdict cannot look like
 * a runner success: every runner-side fact is intact and the runner saw the same
 * partial abort as the PASS leg.
 */
import { defineScenario } from "../../src/preflight/index.ts";
import { R5_CHECK_NAMES, r5Definition } from "./definition.ts";

export default defineScenario(
  r5Definition(
    {
      path: "targets/interrupt-no-ledger.js",
      sha256: "28c3c20729a75f649d7c06e3ba3165c0082abd30e764d23135013d258ecc199b",
    },
    "stop",
    { verdict: "VIOLATION", failedChecks: [R5_CHECK_NAMES.ledgerCarried] },
  ),
);
