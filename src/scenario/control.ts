import type { ControlStep, ResultSelector } from "../contracts/scenario.ts";
import { isNonEmptyString, isRecord } from "../contracts/primitives.ts";
import { ScenarioTableError } from "./errors.ts";
import { selectorOf } from "./table.ts";

/**
 * Control steps (design #3 section 3 as extended by design #4 section 3).
 *
 * A step never waits for wall-clock time: it fires when the launches it names
 * have *started*, which is an event the kernel traces. `resolve` settles one
 * launch; `timeout` and `stop` end the whole run (the first through the kernel's
 * timeout failure kind, the second through its AbortSignal path).
 *
 * Validation happens here and is deliberately strict: a step that names a launch
 * the table does not describe, or a second step that resolves an already-resolved
 * launch, is a contradiction the simulator must not paper over by running anyway.
 */
export interface ParsedControlStep {
  readonly index: number;
  readonly kind: "resolve" | "timeout" | "stop";
  readonly afterStarted: readonly string[];
  /** Target of a `resolve` step; null for the run-level kinds. */
  readonly target: string | null;
  /** Reason of a `stop` step; null for the other kinds. */
  readonly reason: string | null;
}

export interface ControlPlan {
  readonly steps: readonly ParsedControlStep[];
  /** Selectors referenced by any step field: these never auto-complete. */
  readonly controlled: ReadonlySet<string>;
}

function requireKnown(selector: ResultSelector, path: string, known: ReadonlySet<string>): string {
  const normalized = selectorOf(selector);
  if (!known.has(normalized)) {
    throw new ScenarioTableError("control-target-missing", `${path} names '${normalized}' but no result entry declares it`);
  }
  return normalized;
}

function requireAction(step: ControlStep, path: string): "resolve" | "timeout" | "stop" {
  const kinds = ["resolve", "timeout", "stop"].filter((kind) => Object.hasOwn(step, kind));
  if (kinds.length !== 1) {
    throw new ScenarioTableError(
      "invalid-entry",
      `${path} takes exactly one of resolve/timeout/stop, got ${kinds.length === 0 ? "none" : kinds.join(" + ")}`,
    );
  }
  return kinds[0] as "resolve" | "timeout" | "stop";
}

export function parseControlSteps(
  steps: readonly ControlStep[] | undefined,
  entrySelectors: ReadonlySet<string>,
): ControlPlan {
  const controlled = new Set<string>();
  const parsed: ParsedControlStep[] = [];
  const resolveTargets = new Set<string>();

  (steps ?? []).forEach((step, index) => {
    const path = `controls[${index}]`;
    if (!isRecord(step)) throw new ScenarioTableError("invalid-entry", `${path} must be an object`);
    const afterStarted = (step.afterStarted ?? []).map((selector, position) =>
      requireKnown(selector, `${path}.afterStarted[${position}]`, entrySelectors),
    );
    for (const selector of afterStarted) controlled.add(selector);

    const kind = requireAction(step, path);
    if (kind === "resolve") {
      // SAFETY: a resolve step's target is a selector; selectorOf re-validates the shape.
      const target = requireKnown(step.resolve as ResultSelector, `${path}.resolve`, entrySelectors);
      if (resolveTargets.has(target)) {
        throw new ScenarioTableError(
          "control-duplicate-target",
          `${path} resolves '${target}', which an earlier step already resolves: one launch settles once`,
        );
      }
      resolveTargets.add(target);
      controlled.add(target);
      parsed.push({ index, kind, afterStarted, target, reason: null });
      return;
    }
    if (kind === "timeout") {
      if (step.timeout !== true) throw new ScenarioTableError("invalid-entry", `${path}.timeout must be true`);
      parsed.push({ index, kind, afterStarted, target: null, reason: null });
      return;
    }
    if (!isNonEmptyString(step.stop)) {
      throw new ScenarioTableError("invalid-entry", `${path}.stop must be a non-empty reason string`);
    }
    parsed.push({ index, kind, afterStarted, target: null, reason: step.stop });
  });

  return { steps: parsed, controlled };
}
