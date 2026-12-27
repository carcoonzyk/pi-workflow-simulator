import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { granted, messageOf, refusal, refused } from "./refusal.ts";
import type { DocumentTeeth, LifecycleResult, ScenarioLocator, TeethRerun, TeethRunResult, TeethRunner } from "./types.ts";

/**
 * The teeth gate (contract #38 section 5; lifecycle #40 sections 8-9; ticket #61).
 *
 * "提升门禁必须重跑 Scenario 并核对实际失败集合，不能只检查报告存在" - so the gate
 * calls the runner for **every** declared control and compares the set it observed
 * with the set the control declared. The `report` field is deliberately never
 * stat'ed: an old artifact proves an old run, and that is exactly the claim a
 * promotion must not accept.
 *
 * A rerun is a **read**. The scenario bytes are hashed before and after the run, so
 * a runner that materialises a report next to the scenario - or rewrites it - is
 * refused as mutated evidence instead of being trusted with the digest it just
 * changed.
 */
function digestOfFile(path: string): LifecycleResult<string> {
  try {
    return granted(createHash("sha256").update(readFileSync(path)).digest("hex"));
  } catch (error) {
    return refused(refusal("teeth-scenario-missing", `the teeth scenario ${path} cannot be read: ${messageOf(error)}`, path));
  }
}

/** The sorted, duplicate-free view of one failure set; a set is compared as a set. */
function compareSets(actual: readonly string[], declared: readonly string[]): { readonly equal: boolean; readonly actual: readonly string[]; readonly expected: readonly string[] } {
  const actualSet = [...new Set(actual)].sort();
  const expected = [...declared].sort();
  const equal = actualSet.length === expected.length && actualSet.every((name, index) => name === expected[index]);
  return { equal, actual: actualSet, expected };
}

export interface TeethGateRequest {
  /** One entry per case: a single scenario contributes one, a pack contributes one per case. */
  readonly teeth: readonly DocumentTeeth[];
  readonly locate: ScenarioLocator;
  readonly run: TeethRunner;
}

export async function checkTeeth(request: TeethGateRequest): Promise<LifecycleResult<readonly TeethRerun[]>> {
  const controls = request.teeth.flatMap((entry) => entry.teeth.controls.map((control) => ({ caseName: entry.caseName, control })));
  if (controls.length === 0) {
    return refused(refusal("teeth-invalid", "the document declares no teeth control; a scenario with no rerunnable witness proves nothing", ""));
  }
  const reruns: TeethRerun[] = [];
  for (const { caseName, control } of controls) {
    const declared = [...control.failedChecks];
    if (declared.length === 0) {
      return refused(refusal("teeth-invalid", `the control for "${control.scenario}" declares no failing check, so it cannot prove a failure`, ""));
    }
    if (new Set(declared).size !== declared.length) {
      return refused(refusal("teeth-invalid", `the control for "${control.scenario}" declares ${JSON.stringify(declared)}; a failing check may be named once`, ""));
    }
    const target = request.locate(control.scenario);
    if (target === null) {
      return refused(
        refusal("teeth-scenario-missing", `the control names "${control.scenario}", but no candidate or catalog document publishes that reference`, ""),
      );
    }
    const before = digestOfFile(target.path);
    if (!before.ok) return before;

    let outcome: TeethRunResult;
    try {
      outcome = await request.run(target);
    } catch (error) {
      return refused(refusal("teeth-run-failed", `the rerun of "${control.scenario}" threw: ${messageOf(error)}`, target.path));
    }
    if (!outcome.ok) return refused(outcome.refusal);

    const after = digestOfFile(target.path);
    if (!after.ok) return after;
    if (after.value !== before.value) {
      return refused(
        refusal(
          "teeth-source-mutated",
          `the rerun of "${control.scenario}" changed ${target.path} (${before.value} -> ${after.value}); a teeth rerun must be a read`,
          target.path,
        ),
      );
    }
    const compared = compareSets(outcome.failedChecks, declared);
    if (!compared.equal) {
      return refused(
        refusal(
          "teeth-mismatch",
          `the rerun of "${control.scenario}" failed ${JSON.stringify(compared.actual)}, but the control declares ${JSON.stringify(compared.expected)}`,
          target.path,
        ),
      );
    }
    reruns.push({
      reference: control.scenario,
      caseName,
      verdict: outcome.verdict,
      failedChecks: compared.actual,
      sha256Before: before.value,
      sha256After: after.value,
    });
  }
  return granted(reruns);
}
