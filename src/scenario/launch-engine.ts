import type { LaunchChildResult, LaunchOutcome, LaunchRequest } from "../contracts/launch.ts";
import type { ExecutionOutcome } from "../contracts/verdict.ts";
import type { ParsedControlStep } from "./control.ts";
import type { ResultTable, TableRecord } from "./table.ts";
import { selectorOf } from "./table.ts";
import type { ScenarioControlRecord, ScenarioFault, ScenarioFaultCode } from "./types.ts";

/** The structurally identical projection of the kernel's injected launch. */
export type EngineLaunch = (request: LaunchRequest, signal: AbortSignal) => Promise<LaunchOutcome>;

export interface LaunchEngineOptions {
  readonly table: ResultTable;
  readonly steps: readonly ParsedControlStep[];
  /** Latest kernel event number; the only clock a control step may read. */
  readonly eventNumber: () => number;
  /** Ends the whole run (AbortSignal path for `stop`, timeout tag for `timeout`). */
  readonly endRun: (error: Error) => void;
}

export interface FinalizeInput {
  readonly outcome: ExecutionOutcome;
  readonly unsupported: boolean;
  readonly watchdogFired: boolean;
}

export interface LaunchEngine {
  readonly launch: EngineLaunch;
  controls(): readonly ScenarioControlRecord[];
  faults(): readonly ScenarioFault[];
  readonly timeoutFired: boolean;
  readonly stopFired: boolean;
  finalize(input: FinalizeInput): readonly ScenarioFault[];
}

/** The result-table answer for one record: a completed child or a real rejection. */
function settleOutcome(record: TableRecord): LaunchOutcome {
  const fault = record.entry.fault === undefined ? {} : { fault: record.entry.fault };
  if (Object.hasOwn(record.entry, "throw")) {
    // SAFETY: createResultTable validated exactly this shape before the run started.
    const thrown = record.entry.throw as { readonly name: string; readonly message: string };
    return { status: "rejected", error: { name: thrown.name, message: thrown.message }, ...fault };
  }
  return { status: "fulfilled", result: record.entry.return as LaunchChildResult, ...fault };
}

/**
 * The kernel's own timeout failure kind. Its `timeoutMs` timer can only be
 * *scheduled* from a wall clock at run start, so a scenario step - which must
 * fire on an observable event - cannot reach it that way. The abort path is the
 * event-reachable equivalent: the kernel converts an abort reason carrying
 * `workflowErrorKind` into its own `WorkflowScriptError`, so the run ends with
 * exactly the timeout shape its timer would have produced, and the runner knows
 * the trigger was the scenario rather than the watchdog.
 */
function scenarioTimeoutError(index: number): Error {
  return Object.assign(new Error(`Scenario timeout fired by controls[${index}].`), { workflowErrorKind: "timeout" });
}

export function createLaunchEngine(options: LaunchEngineOptions): LaunchEngine {
  const { table, steps, eventNumber, endRun } = options;
  const faultList: ScenarioFault[] = [];
  const controlRecords: ScenarioControlRecord[] = [];
  const opened = new Set<string>();
  const settledSelectors = new Set<string>();
  const held = new Map<string, (outcome: LaunchOutcome) => void>();
  const seenKeys = new Set<string>();
  const fired = new Set<number>();
  let timeoutFired = false;
  let stopFired = false;
  /** True once the run has been ended by the scenario or by a fault. */
  let ended = false;
  let draining = false;
  let finalized = false;

  const fault = (code: ScenarioFaultCode, message: string): void => {
    faultList.push({ code, message });
  };

  /** A runner defect that ends the run: record it, stop the kernel, then refuse. */
  const fail: (code: ScenarioFaultCode, message: string) => never = (code, message) => {
    fault(code, message);
    ended = true;
    const error = new Error(message);
    endRun(error);
    throw error;
  };

  const fireResolve = (step: ParsedControlStep, target: string): void => {
    const settle = held.get(target);
    const record = table.find(target);
    if (settle === undefined || record === undefined) {
      fail("control-target-missing", `controls[${step.index}] resolves '${target}' but no controlled launch was waiting for it`);
    }
    fired.add(step.index);
    held.delete(target);
    settledSelectors.add(target);
    controlRecords.push({ index: step.index, kind: "resolve", targets: [target], at: eventNumber() });
    settle(settleOutcome(record));
  };

  /**
   * The launches a run-level `stop`/`timeout` step acts on: the ones still
   * unsettled when it fires, i.e. the pending work it abandons. `held` holds
   * exactly those (a launch no control step holds settles inside `launch`, so it
   * is never left open), in launch order.
   *
   * The list is never empty. A run-level step that fires with nothing pending
   * claims to end work that already finished - a contradiction in the table, not a
   * step with no target - so it is a runner fault. ReportV1 (report.ts) requires
   * every applied control step to name a `key@occurrence` target, which is the
   * second reason an empty list cannot be published: a report built from it is
   * refused outright before a single byte reaches disk.
   */
  const pendingTargets = (step: ParsedControlStep): string[] => {
    const pending = [...held.keys()];
    if (pending.length === 0) {
      return fail(
        "control-target-missing",
        `controls[${step.index}] is a run-level ${step.kind} step but no launch was still unsettled when it fired: an end step must end pending work, so this table contradicts itself`,
      );
    }
    return pending;
  };

  const fireEnd = (step: ParsedControlStep): void => {
    // Resolved before `fired` is marked: a refused step applies no record at all.
    const targets = pendingTargets(step);
    fired.add(step.index);
    if (step.kind === "timeout") {
      timeoutFired = true;
      ended = true;
      controlRecords.push({ index: step.index, kind: "timeout", targets, at: eventNumber() });
      endRun(scenarioTimeoutError(step.index));
      return;
    }
    stopFired = true;
    ended = true;
    controlRecords.push({ index: step.index, kind: "stop", targets, at: eventNumber() });
    endRun(new Error(step.reason ?? `stopped by controls[${step.index}]`));
  };

  /**
   * Fires every step whose preconditions currently hold, in declaration order.
   *
   * Re-entrancy is impossible by construction: settling a launch resolves a
   * promise the kernel observes asynchronously (its worker is another thread),
   * and `draining` guards the direct recursion anyway.
   */
  const drain = (): void => {
    if (draining || ended) return;
    draining = true;
    try {
      let progressed = true;
      while (progressed && !ended) {
        progressed = false;
        for (const step of steps) {
          if (ended) break;
          if (fired.has(step.index)) continue;
          if (!step.afterStarted.every((selector) => opened.has(selector))) continue;
          if (step.kind === "resolve") {
            const target = step.target ?? "";
            if (!opened.has(target) || settledSelectors.has(target)) continue;
            fireResolve(step, target);
          } else {
            fireEnd(step);
          }
          progressed = true;
        }
      }
    } finally {
      draining = false;
    }
  };

  const launch: EngineLaunch = async (request) => {
    // The identity has one producer (table.ts): a table entry, a control step and
    // an actual launch must spell `key@occurrence` through the same normalizer,
    // or the router can answer the wrong entry while every other seam looks right.
    const selector = selectorOf(request);
    const record = table.find(selector);
    if (record === undefined) {
      const repeat = seenKeys.has(request.key);
      return fail(
        repeat ? "duplicate-match" : "unknown-call",
        repeat
          ? `'${request.key}' launched again as ${selector} but the result table has no entry for it: a repeat launch means the kernel did not reuse the fingerprint`
          : `no result table entry for '${selector}'; the table describes every launch the scenario expects`,
      );
    }
    if (record.consumed) {
      return fail("duplicate-match", `result table entry '${selector}' was already consumed by an earlier launch`);
    }
    record.consumed = true;
    seenKeys.add(request.key);
    opened.add(selector);

    if (!table.isControlled(selector)) {
      const outcome = settleOutcome(record);
      settledSelectors.add(selector);
      drain();
      return outcome;
    }
    const promise = new Promise<LaunchOutcome>((resolve) => {
      held.set(selector, resolve);
    });
    drain();
    return promise;
  };

  const finalize = (input: FinalizeInput): readonly ScenarioFault[] => {
    if (finalized) return [...faultList];
    finalized = true;
    if (input.watchdogFired) {
      fault("watchdog", "the kernel watchdog fired: the simulation waited on work no control step could complete");
    }
    // A run that already carries a runner fault is reported as it is: the census
    // below describes a healthy run's leftovers, not a refused one.
    if (faultList.length > 0) return [...faultList];
    // A scenario-ended run leaves work behind on purpose (R5), and an UNSUPPORTED
    // run may never reach the launches at all - neither is a table defect.
    if (stopFired || timeoutFired || input.unsupported) return [...faultList];

    const outstanding = table.outstanding();
    if (outstanding.length > 0) {
      fault("unconsumed-entry", `result entries were never consumed by any launch: ${outstanding.join(", ")}`);
    }
    if (held.size > 0) {
      fault("unaccounted-pending", `controlled launches were never settled by any control step: ${[...held.keys()].join(", ")}`);
    }
    if (input.outcome === "completed") {
      const unfired = steps.filter((step) => !fired.has(step.index));
      if (unfired.length > 0) {
        fault("control-unfired", `control step(s) never became satisfiable: ${unfired.map((step) => `controls[${step.index}]`).join(", ")}`);
      }
    }
    return [...faultList];
  };

  return {
    launch,
    controls: () => [...controlRecords],
    faults: () => [...faultList],
    get timeoutFired() {
      return timeoutFired;
    },
    get stopFired() {
      return stopFired;
    },
    finalize,
  };
}
