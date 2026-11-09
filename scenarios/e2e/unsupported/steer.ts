/**
 * `runs.steer` is UNSUPPORTED (design #4 section 1): there is no live child to steer.
 * The kernel refuses this attempt itself (no prior launch) before any stub runs, so
 * the capability has to come from the kernel trace - a caught error is still caught.
 */
import { defineScenario } from "../../../src/preflight/index.ts";
import { unsupportedDefinition, type UnsupportedLegSpec } from "./definition.ts";

export const spec: UnsupportedLegSpec = {
  id: "runs.steer",
  target: { path: "targets/surface.js", sha256: "099bc7f8374728a365f21a83a7ca567abaf8337059806417060773a57ee716e6" },
  attempts: ["runs.steer:caught"],
  capabilities: [{ feature: "runs.steer", operation: "runs.steer('lane-a')" }],
};

export default defineScenario(unsupportedDefinition(spec));
