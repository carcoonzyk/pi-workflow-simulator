/**
 * R6 targeted negative control: three declared participants share one integration
 * worktree and start concurrently. `lane-b` (a reviewer, declared a writer) and
 * `integrate-merge` (a merger, declared a writer) both write
 * `internal/server/handler.go`, and their write intervals overlap in monotonic
 * event numbers. Exactly one check red - the overlap check - and the runner's own
 * end state stays a normal completion.
 *
 * `lane-a` is a writer too, on a different path: the check must name the guilty
 * pair rather than flag every writer in the worktree.
 */
import { defineScenario } from "../../src/preflight/index.ts";
import { R6_CHECK_NAMES, R6_DECLARATION, R6_WORKTREE_ROOT, r6Definition } from "./definition.ts";

const integrate = `${R6_WORKTREE_ROOT}/integrate`;

export default defineScenario(
  r6Definition({
    target: {
      path: "targets/concurrent-writers.js",
      sha256: "210b3cf58a5054d0fcfa0f4a3dc0e88a0dcbe62865e222c38d04bb5945d03383",
    },
    cwds: { "lane-a": integrate, "lane-b": integrate, "integrate-merge": integrate },
    declaration: R6_DECLARATION,
    serial: false,
    expect: { verdict: "VIOLATION", failedChecks: [R6_CHECK_NAMES.noOverlappingWrites] },
  }),
);
