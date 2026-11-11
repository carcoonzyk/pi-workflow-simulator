/**
 * Scenario Pack loading (contract #43 section 1, identity #42 section 2).
 *
 * One read, one digest, one parsed document - the same snapshot shape A1 built for
 * single scenarios, so a file changing mid-run can only affect the next run. The
 * pack *envelope* is validated here; per-case validation is deliberately not:
 * a pack whose case #2 is broken must still let case #1 run (contract #43
 * acceptance), so cases stay `unknown` until `build.ts` validates each one.
 */
import { isRecord } from "../../contracts/primitives.ts";
import { readScenarioSnapshot } from "../json/document.ts";
import { pointerJoin, validationIssue, type ValidationIssue } from "../json/issues.ts";
import { deriveScenarioProfile } from "../json/profile.ts";
import { parseScenarioDocument } from "../json/parse.ts";
import type { JsonScenarioContext, JsonScenarioSourceKind, JsonScenarioTarget } from "../json/types.ts";
import { validatePackDocumentAgainstProfile } from "./pack-schema.ts";
import type { JsonScenarioPackMeta } from "./types.ts";

export interface LoadedJsonPack {
  /** realpath: symlink spellings collapse to one identity. */
  readonly path: string;
  readonly sha256: string;
  /** The single byte snapshot; memory only, never serialized into a report. */
  readonly bytes: Uint8Array;
  readonly sourceKind: JsonScenarioSourceKind;
  readonly meta: JsonScenarioPackMeta;
  readonly target: JsonScenarioTarget;
  readonly args: Readonly<Record<string, unknown>>;
  readonly context: JsonScenarioContext | null;
  /** Envelope-validated as objects; each case is shape-checked on its own later. */
  readonly cases: readonly unknown[];
  /** `<family>/<carrier>`; a Carrier Case reference appends `--<case>` (contract #43 §2). */
  readonly reference: string;
}

export type PackLoadResult =
  | { readonly ok: true; readonly pack: LoadedJsonPack }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] };

export function loadJsonScenarioPack(options: { readonly path: string }): PackLoadResult {
  const snapshot = readScenarioSnapshot(options.path);
  if (!snapshot.ok) return { ok: false, issues: snapshot.issues };

  const parsed = parseScenarioDocument(snapshot.snapshot.text);
  if (!parsed.ok) return { ok: false, issues: parsed.issues };

  const profile = deriveScenarioProfile(snapshot.snapshot.path);
  if (!profile.ok) return { ok: false, issues: profile.issues };

  const envelopeIssues = validatePackDocumentAgainstProfile(profile.sourceKind, parsed.value);
  if (envelopeIssues.length > 0) return { ok: false, issues: envelopeIssues };

  // SAFETY: the value just passed the schemas/v2 pack profile (target/args/context
  // shapes, cases-as-objects); `cases` deliberately stays `unknown`.
  const document = parsed.value as Record<string, unknown>;
  const meta = document["meta"] as JsonScenarioPackMeta;
  const context = document["context"];
  return {
    ok: true,
    pack: {
      path: snapshot.snapshot.path,
      sha256: snapshot.snapshot.sha256,
      bytes: snapshot.snapshot.bytes,
      sourceKind: profile.sourceKind,
      meta,
      target: document["target"] as JsonScenarioTarget,
      args: document["args"] as Readonly<Record<string, unknown>>,
      context: isRecord(context) ? (context as JsonScenarioContext) : null,
      cases: document["cases"] as readonly unknown[],
      reference: meta.family + "/" + meta.carrier,
    },
  };
}

/** Case names a caller may select (contract #43 §2): only the well-formed ones. */
export function packCaseNames(pack: LoadedJsonPack): readonly string[] {
  const names: string[] = [];
  for (const entry of pack.cases) {
    if (!isRecord(entry)) continue;
    const name = entry["name"];
    if (typeof name === "string") names.push(name);
  }
  return names;
}

/**
 * Document-level semantic refusals.
 *
 * One rule: case names must be unique. A duplicate makes
 * `<family>/<carrier>--<case>` ambiguous, and contract #43 makes a reference
 * conflict a hard failure rather than a "first match wins" selection.
 */
export function packDocumentIssues(pack: LoadedJsonPack): readonly ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const seen = new Map<string, number>();
  pack.cases.forEach((entry, index) => {
    if (!isRecord(entry)) return;
    const name = entry["name"];
    if (typeof name !== "string") return;
    const prior = seen.get(name);
    if (prior === undefined) {
      seen.set(name, index);
      return;
    }
    issues.push(
      validationIssue(
        "invalid-value",
        "case name " + JSON.stringify(name) + " is already declared by case #" + prior + "; a Carrier Case reference must be unique",
        pointerJoin(pointerJoin("/cases", index), "name"),
      ),
    );
  });
  return issues;
}
