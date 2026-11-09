/**
 * R6 control: one worktree, the same write sets, but the lanes are launched one
 * after another - the second opens after the first settled. Legal serialization
 * must not be reported as a conflict; if this went red, "no overlap" would just
 * mean "no work".
 */
import { defineScenario } from "../../src/preflight/index.ts";
import { R6_DECLARATION, R6_WORKTREE_ROOT, r6Definition } from "./definition.ts";

const integrate = `${R6_WORKTREE_ROOT}/integrate`;

export default defineScenario(
  r6Definition({
    target: {
      path: "targets/serial-writers.js",
      sha256: "d336cd03689f945c781e5b57e216e3b87cc04e593fb8240a8ae98b2c9ec415a9",
    },
    cwds: { "lane-a": integrate, "lane-b": integrate, "integrate-merge": integrate },
    declaration: R6_DECLARATION,
    serial: true,
    expect: { verdict: "PASS", failedChecks: [] },
  }),
);
