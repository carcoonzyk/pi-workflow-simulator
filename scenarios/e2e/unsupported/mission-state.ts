/**
 * Mission state (`state.get` / `state.set`) is UNSUPPORTED (design #4 section 1): it is
 * durable cross-run storage and the simulator models one run. Both operations are
 * touched and both are reported, in touch order.
 */
import { defineScenario } from "../../../src/preflight/index.ts";
import { unsupportedDefinition, type UnsupportedLegSpec } from "./definition.ts";

export const spec: UnsupportedLegSpec = {
  id: "mission.state",
  target: { path: "targets/surface.js", sha256: "099bc7f8374728a365f21a83a7ca567abaf8337059806417060773a57ee716e6" },
  attempts: ["state.get:caught", "state.set:caught"],
  capabilities: [
    { feature: "mission.state", operation: "state.get('phase')" },
    { feature: "mission.state", operation: "state.set('phase')" },
  ],
};

export default defineScenario(unsupportedDefinition(spec));
