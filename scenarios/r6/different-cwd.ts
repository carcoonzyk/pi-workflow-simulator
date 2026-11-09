/**
 * R6 control: the same declaration, the same overlapping lifetimes, the same
 * shared write path - but each participant works in its own worktree. The overlap
 * check must stay green: a same-cwd-only rule that flagged this would be a false
 * positive, not a stricter guard.
 */
import { defineScenario } from "../../src/preflight/index.ts";
import { R6_DECLARATION, R6_WORKTREE_ROOT, r6Definition } from "./definition.ts";

const root = R6_WORKTREE_ROOT;

export default defineScenario(
  r6Definition({
    target: {
      path: "targets/concurrent-writers.js",
      sha256: "210b3cf58a5054d0fcfa0f4a3dc0e88a0dcbe62865e222c38d04bb5945d03383",
    },
    cwds: { "lane-a": `${root}/475-a`, "lane-b": `${root}/475-b`, "integrate-merge": `${root}/integrate` },
    declaration: R6_DECLARATION,
    serial: false,
    expect: { verdict: "PASS", failedChecks: [] },
  }),
);
