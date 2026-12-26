import { buildScenarioIdentity } from "./identity.ts";
import { readScenarioSnapshot } from "./document.ts";
import type { ValidationIssue } from "./issues.ts";
import { parseScenarioDocument } from "./parse.ts";
import { deriveScenarioProfile } from "./profile.ts";
import { validateDocumentAgainstProfile } from "./schema.ts";
import { scenarioSemanticIssues } from "./semantic.ts";
import type { JsonScenarioDocumentV2, LoadedJsonScenario } from "./types.ts";

/**
 * The one JSON scenario loading pipeline (lane A1, pi-workflow-simulator#51).
 *
 * Stages, in order, all consuming the same byte snapshot:
 * read bytes -> sha256 -> strict UTF-8 -> strict JSON AST -> profile from
 * realpath -> schema profile -> pure semantics -> identity. The first stage that
 * refuses returns its issues; nothing later runs, so a malformed document can
 * never reach a partial "loaded" state. Loading never executes the target, never
 * writes artifacts and never produces a verdict - that is lane A3/A4's job.
 */
export interface LoadJsonScenarioOptions {
  readonly path: string;
}

export type JsonScenarioLoadResult =
  | { readonly ok: true; readonly scenario: LoadedJsonScenario }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] };

export function loadJsonScenario(options: LoadJsonScenarioOptions): JsonScenarioLoadResult {
  const snapshot = readScenarioSnapshot(options.path);
  if (!snapshot.ok) return { ok: false, issues: snapshot.issues };

  const parsed = parseScenarioDocument(snapshot.snapshot.text);
  if (!parsed.ok) return { ok: false, issues: parsed.issues };

  const profile = deriveScenarioProfile(snapshot.snapshot.path);
  if (!profile.ok) return { ok: false, issues: profile.issues };

  const schemaIssues = validateDocumentAgainstProfile(profile.sourceKind, parsed.value);
  if (schemaIssues.length > 0) return { ok: false, issues: schemaIssues };

  const semanticIssues = scenarioSemanticIssues(parsed.value);
  if (semanticIssues.length > 0) return { ok: false, issues: semanticIssues };

  // SAFETY: `parsed.value` just passed schemas/v2/<profile>.schema.json, which is
  // the machine-readable definition of JsonScenarioDocumentV2; the cast rests on
  // that validation, and on nothing else.
  const document = parsed.value as JsonScenarioDocumentV2;
  const identity = buildScenarioIdentity({
    path: snapshot.snapshot.path,
    sha256: snapshot.snapshot.sha256,
    sourceKind: profile.sourceKind,
    meta: document.meta,
  });
  return { ok: true, scenario: { identity, document, bytes: snapshot.snapshot.bytes } };
}
