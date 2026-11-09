/**
 * `runs.host` is UNSUPPORTED (design #4 section 1): the simulator never runs a host
 * command. The script catches the refusal and claims PASS; the ledger still wins.
 */
import { defineScenario } from "../../../src/preflight/index.ts";
import { unsupportedDefinition, type UnsupportedLegSpec } from "./definition.ts";

export const spec: UnsupportedLegSpec = {
  id: "runs.host",
  target: { path: "targets/surface.js", sha256: "099bc7f8374728a365f21a83a7ca567abaf8337059806417060773a57ee716e6" },
  attempts: ["runs.host:caught"],
  capabilities: [{ feature: "runs.host", operation: "runs.host('ci')" }],
};

export default defineScenario(unsupportedDefinition(spec));
