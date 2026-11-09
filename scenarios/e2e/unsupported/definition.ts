/**
 * E2E UNSUPPORTED surface (#23 item 2; design #4 section 1, #6 section 2).
 *
 * Every leg touches exactly one unmodelled capability, **catches the refusal**, and
 * then claims success in its own return value. The verdict must stay UNSUPPORTED:
 * a script's own catch is not evidence, and the capability ledger is written before
 * the refusal so the claim cannot launder it.
 *
 * The expected capability is declared per leg next to the code that provokes it, so
 * the test can compare the *production* triple (`feature`, `operation`) rather than
 * trusting a verdict string.
 */
import assert from "node:assert/strict";
import type {
  InvariantCheck,
  ResultEntry,
  ScenarioDefinition,
  ScenarioTarget,
} from "../../../src/contracts/scenario.ts";
import { isRecord } from "../../../src/contracts/primitives.ts";

/** The two coordinates the run must name; `reason` is asserted non-empty separately. */
export interface ExpectedCapability {
  readonly feature: string;
  readonly operation: string;
}

export interface UnsupportedLegSpec {
  /** The `args.surface` value the target branches on. */
  readonly id: string;
  readonly target: ScenarioTarget;
  readonly results?: readonly ResultEntry[];
  /** The attempt records the target is expected to return, in order. */
  readonly attempts: readonly string[];
  /** The capability triples the ledger must carry, in touch order. */
  readonly capabilities: readonly ExpectedCapability[];
  /** What the target's own claims must say - for the real-facts leg only. */
  readonly claims?: Readonly<Record<string, string>>;
  /** The success claim the target makes in its return value (default `PASS`). */
  readonly claim?: string;
}

/** One check name for every leg: the same assertion, so a leg cannot pass on a different rule. */
export const UNSUPPORTED_CHECK_NAME = "the-workflow-swallowed-the-refusal-and-still-claimed-pass";

function unsupportedCheck(spec: UnsupportedLegSpec): InvariantCheck {
  return ({ result }) => {
    assert.equal(
      result.outcome,
      "unsupported",
      "the execution boundary is the capability ledger, not the target's return value",
    );
    const value = result.value;
    assert.ok(isRecord(value), `the target returned no record, saw ${typeof value}`);
    assert.equal(value["surface"], spec.id, "the leg really exercised the surface it declares");
    assert.deepEqual(value["attempts"], spec.attempts, "the attempt trace proves the script caught (or settled) the attempt");
    assert.equal(value["claim"], spec.claim ?? "PASS", "the target's own success claim is preserved in the evidence");
    if (spec.claims !== undefined) {
      assert.deepEqual(value["claims"], spec.claims, "the target's real-fact claims are all UNSUPPORTED");
    }
  };
}

export function unsupportedDefinition(spec: UnsupportedLegSpec): ScenarioDefinition {
  return {
    target: spec.target,
    args: { ticket: 23, surface: spec.id },
    results: spec.results ?? [],
    checks: { [UNSUPPORTED_CHECK_NAME]: unsupportedCheck(spec) },
    expect: { verdict: "UNSUPPORTED", failedChecks: [] },
  };
}
