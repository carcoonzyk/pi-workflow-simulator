/**
 * R6 control: `probe` runs concurrently with a writer in the same worktree, and
 * its agent is `worker` - the name a writer would use. It is read-only because the
 * scenario declares it a reader with an empty write set, which is the only thing
 * the check is allowed to consult. A guard that inferred read-only from an agent
 * name (or a writer from the `worker` label) would disagree with this leg.
 */
import { defineScenario } from "../../src/preflight/index.ts";
import { R6_READ_ONLY_DECLARATION, R6_WORKTREE_ROOT, r6Definition } from "./definition.ts";

const integrate = `${R6_WORKTREE_ROOT}/integrate`;

export default defineScenario(
  r6Definition({
    target: {
      path: "targets/concurrent-writers.js",
      sha256: "210b3cf58a5054d0fcfa0f4a3dc0e88a0dcbe62865e222c38d04bb5945d03383",
    },
    cwds: { "lane-a": integrate, probe: integrate },
    declaration: R6_READ_ONLY_DECLARATION,
    serial: false,
    expect: { verdict: "PASS", failedChecks: [] },
  }),
);
