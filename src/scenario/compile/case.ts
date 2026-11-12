/**
 * One case document -> one ScenarioDefinition (lane A3, pi-workflow-simulator#52).
 *
 * The compiled definition *is* the existing `ScenarioDefinition`: same target
 * identity, same result table entries, same control steps, same expect shape. The
 * only thing A3 adds is what turns authored data into an assertion function, so
 * the run continues through the measured pipeline (`runScenario`, `runChecks`,
 * `composeVerdict`, `compareExpectation`) instead of a second execution kernel.
 */
import type { ControlStep, ResultEntry, ScenarioDefinition } from "../../contracts/scenario.ts";
import type { ValidationIssue } from "../json/issues.ts";
import type { JsonControlStep, JsonResultEntry, JsonScenarioDocumentV2 } from "../json/types.ts";
import { compileJsonChecks } from "./checks.ts";
import { exactCaseDigest } from "./digest.ts";
import { assetIssues, resolveAssetPath } from "./path.ts";
import type { CaseCompileInput, CompiledScenarioCase } from "./types.ts";

export type CaseCompileResult =
  | { readonly ok: true; readonly scenario: CompiledScenarioCase }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] };

/**
 * The JSON result entries as the runtime union.
 *
 * `schemas/v2` `$defs/resultEntry` is a oneOf on `return`/`throw`, which is exactly
 * the union `ResultEntry` encodes; A1 validated the document against it before this
 * call, so the two spellings describe the same values.
 */
function toResultEntries(entries: readonly JsonResultEntry[]): readonly ResultEntry[] {
  // SAFETY: validator-accepted resultEntry is "exactly one of return/throw" (schema oneOf)
  return entries as unknown as readonly ResultEntry[];
}

/** Same reasoning for control steps: oneOf resolve/timeout/stop (contract #38 §2). */
function toControlSteps(steps: readonly JsonControlStep[]): readonly ControlStep[] {
  // SAFETY: validator-accepted controlStep is "exactly one of resolve/timeout/stop" (schema oneOf)
  return steps as unknown as readonly ControlStep[];
}

type TargetResolution =
  | { readonly ok: true; readonly path: string }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] };

/**
 * Where the run will read the target bytes from (W9/oracle ruling).
 *
 * An absolute target.path is left exactly as authored: it is a draft-only shape,
 * the catalog profile refuses it in the schema, and the preflight already reads it.
 * A package-relative path is resolved here - once, through the shared resolver -
 * so validate and run cannot disagree about which file the document named, and a
 * missing file, a directory, an escaping symlink or an unsafe segment is a
 * *located refusal* (invalid-path / unreadable-source) instead of a crash further
 * down the pipeline.
 */
function resolveDocumentTarget(input: CaseCompileInput): TargetResolution {
  const resolution = resolveAssetPath({
    scenarioPath: input.identity.path,
    value: input.document.target.path,
    profile: input.identity.sourceKind,
  });
  return resolution.ok ? { ok: true, path: resolution.asset.absolute } : { ok: false, issues: assetIssues(resolution, "/target/path") };
}

export function compileCaseDocument(input: CaseCompileInput): CaseCompileResult {
  const document: JsonScenarioDocumentV2 = input.document;
  const target = resolveDocumentTarget(input);
  if (!target.ok) return { ok: false, issues: target.issues };

  const compiledChecks = compileJsonChecks(document.checks);
  if (!compiledChecks.ok) return { ok: false, issues: compiledChecks.issues };

  const definition: ScenarioDefinition = {
    target: { path: target.path, sha256: document.target.sha256 },
    args: document.args,
    results: toResultEntries(document.results),
    ...(document.controls === undefined ? {} : { controls: toControlSteps(document.controls) }),
    checks: compiledChecks.compiled.checks,
    expect: {
      verdict: document.expect.verdict,
      ...(document.expect.failedChecks === undefined
        ? {}
        : { failedChecks: document.expect.failedChecks }),
    },
  };

  return {
    ok: true,
    scenario: {
      kind: input.kind,
      caseName: input.caseName,
      identity: input.identity,
      document,
      definition,
      checks: compiledChecks.compiled.identities,
      exactCaseDigest: exactCaseDigest(document),
    },
  };
}
