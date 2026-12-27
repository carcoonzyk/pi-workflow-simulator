import type { CheckStatus, ExecutionOutcome, SimulationVerdict } from "./verdict.ts";
import type { LaunchFault } from "./launch.ts";

/** Scenario contract version written into every report (pi-workflow-simulator#3). */
export const SCENARIO_CONTRACT_VERSION = 1;

/** Occurrence defaults to the first actual launch of a key. */
export const DEFAULT_OCCURRENCE = 1;

/** Untouched workflow script: path plus content digest, never a rewritten copy. */
export interface ScenarioTarget {
  readonly path: string;
  readonly sha256: string;
}

/** `{ key, occurrence }` selector; a bare string is shorthand for occurrence 1. */
export interface ResultSelector {
  readonly key: string;
  readonly occurrence?: number;
}

/** Explicit completion control step (pi-workflow-simulator#4 section 3). */
export interface ResolveControlStep {
  readonly afterStarted?: readonly ResultSelector[];
  readonly resolve: ResultSelector;
}

/** Kernel timeout path; the simulator scheduler decides when it fires. */
export interface TimeoutControlStep {
  readonly afterStarted?: readonly ResultSelector[];
  readonly timeout: true;
}

/** AbortSignal path; the reason string is preserved as kernel fact. */
export interface StopControlStep {
  readonly afterStarted?: readonly ResultSelector[];
  readonly stop: string;
}

export type ControlStep = ResolveControlStep | TimeoutControlStep | StopControlStep;

/** Normal child result, including the real `{ ok: false, error }` failure shape. */
export interface ResultReturnEntry {
  readonly when: ResultSelector;
  readonly return: unknown;
  readonly throw?: never;
  readonly fault?: LaunchFault;
}

/** Launch rejection; only the plain `{ name, message }` shape is promised by v0.1. */
export interface ResultThrowEntry {
  readonly when: ResultSelector;
  readonly throw: { readonly name: string; readonly message: string };
  readonly return?: never;
  readonly fault?: LaunchFault;
}

/** Exactly one of `return` / `throw`, matched on `when`, order in the array means nothing. */
export type ResultEntry = ResultReturnEntry | ResultThrowEntry;

/** One observable actual launch (pi-workflow-simulator#6 section 1). */
export interface CallProjection {
  readonly callId: string;
  readonly key: string;
  readonly occurrence: number;
  readonly params: Readonly<Record<string, unknown>>;
  /** Monotonic event number, never wall-clock time. */
  readonly openedAt: number;
  /** Monotonic event number of settlement, null while pending. */
  readonly settledAt: number | null;
  readonly outcome: "fulfilled" | "rejected" | "pending";
  readonly result?: unknown;
  readonly fault?: LaunchFault;
}

/** Target script result as exposed to checks: value or public rejection. */
export interface ScenarioResultView {
  readonly outcome: ExecutionOutcome;
  readonly value?: unknown;
  readonly error?: { readonly name: string; readonly message: string };
}

/** Read-only evidence handed to one invariant check. */
export interface CheckContext {
  readonly result: ScenarioResultView;
  readonly calls: readonly CallProjection[];
}

/** Named in-scenario TypeScript assertion; it may read evidence, never control the runtime. */
export type InvariantCheck = (context: CheckContext) => void | Promise<void>;

/** Expected reproduction, compared separately from the actual verdict. */
export interface ReproductionExpectation {
  readonly verdict: SimulationVerdict;
  /** Exact failed check names required for a precise reproduction; defaults to none. */
  readonly failedChecks?: readonly string[];
}

/** One scenario module default export (pi-workflow-simulator#3 Resolution). */
export interface ScenarioDefinition {
  readonly target: ScenarioTarget;
  readonly args: Readonly<Record<string, unknown>>;
  readonly results: readonly ResultEntry[];
  readonly controls?: readonly ControlStep[];
  readonly checks: Readonly<Record<string, InvariantCheck>>;
  readonly expect: ReproductionExpectation;
}

/** Recorded outcome of one check inside a report. */
export interface CheckRecord {
  readonly name: string;
  readonly status: CheckStatus;
  readonly message?: string;
}
