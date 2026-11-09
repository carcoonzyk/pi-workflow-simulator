/**
 * The end-to-end leg registry (pi-workflow-simulator#23).
 *
 * Every entry is a *committed* scenario module under `scenarios/e2e/**`; the metadata
 * next to it (the fault code, the expected capability triples) is imported from the
 * leg itself, not re-typed here. A leg whose declaration and whose report disagree
 * therefore fails the test instead of quietly measuring a second copy of the
 * expectation.
 */
import type { ScenarioDefinition } from "../../src/contracts/scenario.ts";
import type { ErrorCase } from "../../scenarios/e2e/errors/definition.ts";
import type { UnsupportedLegSpec } from "../../scenarios/e2e/unsupported/definition.ts";

import okFalse from "../../scenarios/e2e/outcomes/ok-false.ts";
import throwsOutcome from "../../scenarios/e2e/outcomes/throws.ts";
import timeout from "../../scenarios/e2e/outcomes/timeout.ts";
import mismatch from "../../scenarios/e2e/outcomes/mismatch.ts";

import { spec as lanesSpec } from "../../scenarios/e2e/unsupported/lanes.ts";
import { spec as hostSpec } from "../../scenarios/e2e/unsupported/host.ts";
import { spec as statusSpec } from "../../scenarios/e2e/unsupported/status.ts";
import { spec as steerSpec } from "../../scenarios/e2e/unsupported/steer.ts";
import { spec as missionStateSpec } from "../../scenarios/e2e/unsupported/mission-state.ts";
import { spec as timerSpec } from "../../scenarios/e2e/unsupported/timer.ts";
import { spec as crossProcessResumeSpec } from "../../scenarios/e2e/unsupported/cross-process-resume.ts";
import { spec as realFactsSpec } from "../../scenarios/e2e/unsupported/real-facts.ts";
import lanesLeg from "../../scenarios/e2e/unsupported/lanes.ts";
import hostLeg from "../../scenarios/e2e/unsupported/host.ts";
import statusLeg from "../../scenarios/e2e/unsupported/status.ts";
import steerLeg from "../../scenarios/e2e/unsupported/steer.ts";
import missionStateLeg from "../../scenarios/e2e/unsupported/mission-state.ts";
import timerLeg from "../../scenarios/e2e/unsupported/timer.ts";
import crossProcessResumeLeg from "../../scenarios/e2e/unsupported/cross-process-resume.ts";
import realFactsLeg from "../../scenarios/e2e/unsupported/real-facts.ts";

import unknownCall from "../../scenarios/e2e/errors/unknown-call.ts";
import unconsumedEntry from "../../scenarios/e2e/errors/unconsumed-entry.ts";
import duplicateEntry from "../../scenarios/e2e/errors/duplicate-entry.ts";
import repeatKeyControl from "../../scenarios/e2e/errors/repeat-key-control.ts";

export interface Leg {
  readonly id: string;
  /** Repository-relative (to `scenarios/e2e/`) module path. */
  readonly file: string;
  readonly definition: ScenarioDefinition;
}

export interface UnsupportedLeg extends Leg {
  readonly spec: UnsupportedLegSpec;
}

export interface ErrorLeg extends Leg {
  readonly fault: ErrorCase;
}

export const OUTCOME_LEGS: readonly Leg[] = [
  { id: "ok-false", file: "outcomes/ok-false.ts", definition: okFalse },
  { id: "throws", file: "outcomes/throws.ts", definition: throwsOutcome },
  { id: "timeout", file: "outcomes/timeout.ts", definition: timeout },
];

/** The expectation negative control (exit code 1): same target, an unmet prediction. */
export const MISMATCH_LEG: Leg = { id: "mismatch", file: "outcomes/mismatch.ts", definition: mismatch };

export const UNSUPPORTED_LEGS: readonly UnsupportedLeg[] = [
  { id: "runs.lanes", file: "unsupported/lanes.ts", definition: lanesLeg, spec: lanesSpec },
  { id: "runs.host", file: "unsupported/host.ts", definition: hostLeg, spec: hostSpec },
  { id: "runs.status", file: "unsupported/status.ts", definition: statusLeg, spec: statusSpec },
  { id: "runs.steer", file: "unsupported/steer.ts", definition: steerLeg, spec: steerSpec },
  { id: "mission.state", file: "unsupported/mission-state.ts", definition: missionStateLeg, spec: missionStateSpec },
  { id: "timer", file: "unsupported/timer.ts", definition: timerLeg, spec: timerSpec },
  {
    id: "cross-process-resume",
    file: "unsupported/cross-process-resume.ts",
    definition: crossProcessResumeLeg,
    spec: crossProcessResumeSpec,
  },
  { id: "real-facts", file: "unsupported/real-facts.ts", definition: realFactsLeg, spec: realFactsSpec },
];

export const ERROR_LEGS: readonly ErrorLeg[] = [
  { id: "unknown-call", file: "errors/unknown-call.ts", definition: unknownCall, fault: "unknown-call" },
  { id: "unconsumed-entry", file: "errors/unconsumed-entry.ts", definition: unconsumedEntry, fault: "unconsumed-entry" },
  { id: "duplicate-entry", file: "errors/duplicate-entry.ts", definition: duplicateEntry, fault: "duplicate-entry" },
];

/** Reachability control for `duplicate-match`: the kernel refuses the repeat itself. */
export const REPEAT_KEY_CONTROL: Leg = { id: "repeat-key-control", file: "errors/repeat-key-control.ts", definition: repeatKeyControl };

/** The deliberately malformed module the preflight must refuse before any run. */
export const INVALID_ENTRY_SCENARIO = "errors/invalid-entry-scenario.ts";
