/**
 * `runs.status` is UNSUPPORTED (design #4 section 1): child state lookups need a real
 * run registry. The refusal is caught; the ledger still wins.
 */
import { defineScenario } from "../../../src/preflight/index.ts";
import { unsupportedDefinition, type UnsupportedLegSpec } from "./definition.ts";

export const spec: UnsupportedLegSpec = {
  id: "runs.status",
  target: { path: "targets/surface.js", sha256: "099bc7f8374728a365f21a83a7ca567abaf8337059806417060773a57ee716e6" },
  attempts: ["runs.status:caught"],
  capabilities: [{ feature: "runs.status", operation: "runs.status('lane-a')" }],
};

export default defineScenario(unsupportedDefinition(spec));
