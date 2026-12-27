#!/usr/bin/env node
/**
 * Prints the B6 leg matrix (pi-workflow-simulator#23) as one JSON line per leg.
 *
 * The point is a machine-produced counterpart to the mapping table in README.md: a
 * reader does not have to trust the prose, and a leg that starts reporting a
 * different verdict or capability shows up as a diff. It runs the same committed
 * modules the gate runs - nothing is re-modelled here.
 *
 *   node docs/evidence/B/inspect-legs.mjs
 */
import { loadScenarioModule } from "../../../src/cli/index.ts";
import { legPath, runLeg } from "../../../test/e2e/harness.ts";
import {
  ERROR_LEGS,
  INVALID_ENTRY_SCENARIO,
  MISMATCH_LEG,
  OUTCOME_LEGS,
  REPEAT_KEY_CONTROL,
  UNSUPPORTED_LEGS,
} from "../../../test/e2e/registry.ts";

/** The facts worth diffing; every value comes from the run, not from the spec. */
function row(group, id, result) {
  return {
    group,
    id,
    verdict: result.verdict,
    boundary: result.execution.outcome,
    expectationMatched: result.expectation.matched,
    faults: result.faults.map((fault) => fault.code),
    checks: result.checks.map((check) => `${check.name}:${check.status}`),
    launches: result.calls.map((call) => `${call.key}@${call.occurrence}:${call.outcome}`),
    unsupported: (result.kernel?.unsupported ?? []).map((capability) => `${capability.feature}|${capability.operation}`),
  };
}

for (const leg of OUTCOME_LEGS) console.log(JSON.stringify(row("outcome", leg.id, await runLeg(leg.file, leg.definition))));
console.log(JSON.stringify(row("outcome", MISMATCH_LEG.id, await runLeg(MISMATCH_LEG.file, MISMATCH_LEG.definition))));
for (const leg of UNSUPPORTED_LEGS) console.log(JSON.stringify(row("unsupported", leg.id, await runLeg(leg.file, leg.definition))));
for (const leg of ERROR_LEGS) console.log(JSON.stringify(row("simulation-error", leg.id, await runLeg(leg.file, leg.definition))));
console.log(JSON.stringify(row("control", REPEAT_KEY_CONTROL.id, await runLeg(REPEAT_KEY_CONTROL.file, REPEAT_KEY_CONTROL.definition))));

const refused = await loadScenarioModule(legPath(INVALID_ENTRY_SCENARIO));
console.log(
  JSON.stringify({
    group: "control",
    id: "invalid-entry",
    preflightRefused: !refused.ok,
    kind: refused.ok ? null : refused.error.kind,
    message: refused.ok ? null : refused.error.message,
  }),
);
