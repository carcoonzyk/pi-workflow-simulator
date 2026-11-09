/**
 * Real Git / OneDev / file verification without a read-only fact adapter is
 * UNSUPPORTED (design #6 section 5; #23 excludes the R7 adapter itself).
 *
 * A workflow can only obtain an external fact through `runs.host`, and the simulator
 * has no host. The leg proves the important half: no fake launch and no fake host is
 * fabricated to make the claim "VERIFIED" stick.
 */
import { defineScenario } from "../../../src/preflight/index.ts";
import { unsupportedDefinition, type UnsupportedLegSpec } from "./definition.ts";

export const spec: UnsupportedLegSpec = {
  id: "real-facts",
  target: { path: "targets/real-facts.js", sha256: "0ed2484c97d7822e9d3f1df82043d37c04c2e5f646a2430f707a108025853ac3" },
  attempts: ["runs.host('git'):caught", "runs.host('onedev'):caught", "runs.host('fs'):caught"],
  capabilities: [
    { feature: "runs.host", operation: "runs.host('git')" },
    { feature: "runs.host", operation: "runs.host('onedev')" },
    { feature: "runs.host", operation: "runs.host('fs')" },
  ],
  claims: { git: "UNSUPPORTED", onedev: "UNSUPPORTED", fs: "UNSUPPORTED" },
  // The workflow's own word for it, preserved as evidence and never as a verdict.
  claim: "VERIFIED",
};

export default defineScenario(unsupportedDefinition(spec));
