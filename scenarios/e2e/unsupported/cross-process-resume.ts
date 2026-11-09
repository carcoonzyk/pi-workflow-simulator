/**
 * Cross-process real recovery is UNSUPPORTED (design #4 section 5, #6 section 5): a
 * keyed workflow receipt needs the real run store. The admission hook refuses the
 * keyed reference before any launch, and the script's catch cannot turn that into a
 * resumed session.
 */
import { defineScenario } from "../../../src/preflight/index.ts";
import { unsupportedDefinition, type UnsupportedLegSpec } from "./definition.ts";

export const spec: UnsupportedLegSpec = {
  id: "cross-process-resume",
  target: { path: "targets/surface.js", sha256: "099bc7f8374728a365f21a83a7ca567abaf8337059806417060773a57ee716e6" },
  attempts: ["runs.run.resume:caught"],
  capabilities: [{ feature: "runs.run.resume", operation: "runs.run('lane-a').resume" }],
};

export default defineScenario(unsupportedDefinition(spec));
