/**
 * A script-owned timer is UNSUPPORTED (design #4 section 1): it would let a workflow
 * finish on a clock the scenario never observes. The refusal comes from the static
 * census, before the script runs, so catching the TypeError changes nothing.
 *
 * The timer read lives in its own target file: the census scans a whole script, so a
 * shared target would report the timer capability on every other surface's leg.
 */
import { defineScenario } from "../../../src/preflight/index.ts";
import { unsupportedDefinition, type UnsupportedLegSpec } from "./definition.ts";

export const spec: UnsupportedLegSpec = {
  id: "timer",
  target: { path: "targets/timer.js", sha256: "53f1dd872586c73c7229ccd8ba6cd997ac6cc42c0e41b8abfb8b1df56bce4954" },
  attempts: ["timer.setTimeout:caught"],
  capabilities: [{ feature: "timer.setTimeout", operation: "read" }],
};

export default defineScenario(unsupportedDefinition(spec));
