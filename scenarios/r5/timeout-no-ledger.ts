/**
 * R5 targeted negative control (timeout): the ledger-less target ended through the
 * kernel's timeout shape. The designated check is red for the same reason as the
 * stop leg - the missing ledger, not the timeout - which is what makes it a
 * mechanism-specific control rather than an expected-verdict shortcut.
 */
import { defineScenario } from "../../src/preflight/index.ts";
import { R5_CHECK_NAMES, r5Definition } from "./definition.ts";

export default defineScenario(
  r5Definition(
    {
      path: "targets/interrupt-no-ledger.js",
      sha256: "28c3c20729a75f649d7c06e3ba3165c0082abd30e764d23135013d258ecc199b",
    },
    "timeout",
    { verdict: "VIOLATION", failedChecks: [R5_CHECK_NAMES.ledgerCarried] },
  ),
);
