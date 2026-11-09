/**
 * `runs.lanes` is UNSUPPORTED (design #4 section 1). Unlike the host-side stubs the
 * kernel does not refuse the lane call - it records the lane plan and runs its stage
 * launches - so the capability is recorded from the plan and the stage launch stays
 * visible as an ordinary call. The scenario therefore has to describe that stage.
 */
import { defineScenario } from "../../../src/preflight/index.ts";
import { unsupportedDefinition, type UnsupportedLegSpec } from "./definition.ts";

export const spec: UnsupportedLegSpec = {
  id: "runs.lanes",
  target: { path: "targets/surface.js", sha256: "099bc7f8374728a365f21a83a7ca567abaf8337059806417060773a57ee716e6" },
  results: [{ when: { key: "lane-a.s1" }, return: { ok: true, output: "E2E_LANE_STAGE_DONE" } }],
  attempts: ["runs.lanes:settled"],
  capabilities: [{ feature: "runs.lanes", operation: "runs.lanes" }],
};

export default defineScenario(unsupportedDefinition(spec));
