/**
 * Compile orchestration: one selected case, or a whole pack (lane A3).
 *
 * Two entry points, one compilation path:
 *
 * - `compileScenarioCase` reads one file once, resolves the selected case and
 *   compiles *only that case*; `validate` and `run` both call it (#45 section 1),
 *   so a green validate and a green run are green for the same reason.
 * - `buildScenarioPack` validates every case of a pack, because a build that only
 *   looked at the selected case would ship a pack with a broken sibling.
 *
 * The classification is the contract's (#45 section 2): `usage-error` is a wrong
 * call, `invalid` is refused bytes, `compiled` is the only state that may run.
 */
import { isRecord } from "../../contracts/primitives.ts";
import { buildScenarioIdentity } from "../json/identity.ts";
import { loadJsonScenario, scenarioSemanticIssues } from "../json/index.ts";
import { validationIssue, type ValidationIssue } from "../json/issues.ts";
import type { JsonScenarioDocumentV2 } from "../json/types.ts";
import { compileCaseDocument } from "./case.ts";
import { loadJsonScenarioPack, packCaseNames, packDocumentIssues, type LoadedJsonPack } from "./pack.ts";
import { validatePackCaseAgainstProfile } from "./pack-schema.ts";
import { packCaseName } from "./reference.ts";
import { documentKindOf, selectScenarioCase } from "./selection.ts";
import type {
  JsonScenarioPackCase,
  PackCaseOutcome,
  ScenarioCompileOutcome,
  ScenarioPackBuild,
  ScenarioPackBuildOutcome,
} from "./types.ts";
import { scenarioUsage } from "./usage.ts";

export interface CompileScenarioCaseInput {
  readonly path: string;
  /** Pack case name; a single scenario must not carry one (contract #43 §2). */
  readonly case?: string | undefined;
}

function nonJsonSource(path: string): string {
  return (
    JSON.stringify(path) +
    " is neither *.scenario.json nor *.pack.json; since the hard cutover (pi-workflow-simulator#68) the CLI refuses it earlier by name as scenario.unsupported-format, and this message is the compile-layer half of the same rule"
  );
}

/** Case-relative pointers become pack-relative ones, so one pointer addresses the file. */
function casePointer(index: number): (issue: ValidationIssue) => ValidationIssue {
  return (issue) => ({ ...issue, pointer: "/cases/" + index + issue.pointer });
}

/**
 * Shared pack fields + the selected case (contract #43 section 1).
 *
 * A case contributes results/controls/checks/expect/teeth; target/args/context
 * come from the pack and cannot be overridden. The composed value is a
 * single-scenario document, which is what lets A1's existing semantic rules
 * (unique check names, failedChecks/verdict agreement, unique selectors) apply to
 * pack cases without a second implementation.
 */
function composeCaseDocument(pack: LoadedJsonPack, caseValue: JsonScenarioPackCase): JsonScenarioDocumentV2 {
  return {
    contractVersion: 2,
    meta: {
      family: pack.meta.family,
      // The `--` join has exactly one spelling (reference.ts); the identity below
      // derives `<family>/<name>` from this value, so it cannot drift from
      // packCaseReference().
      name: packCaseName(pack.meta.carrier, caseValue.name),
      title: caseValue.title,
    },
    target: pack.target,
    args: pack.args,
    results: caseValue.results,
    checks: caseValue.checks,
    expect: caseValue.expect,
    ...(pack.context === null ? {} : { context: pack.context }),
    ...(caseValue.controls === undefined ? {} : { controls: caseValue.controls }),
    ...(pack.meta.source === undefined ? {} : { source: pack.meta.source }),
    ...(caseValue.teeth === undefined ? {} : { teeth: caseValue.teeth }),
    ...(pack.meta.reviewRef === undefined ? {} : { reviewRef: pack.meta.reviewRef }),
  };
}

function compilePackCaseAt(pack: LoadedJsonPack, index: number, raw: unknown): PackCaseOutcome {
  const caseName = isRecord(raw) && typeof raw["name"] === "string" ? raw["name"] : null;
  if (!isRecord(raw)) {
    return {
      status: "invalid",
      index,
      caseName,
      issues: [validationIssue("invalid-type", "every pack case must be an object", "/cases/" + index)],
    };
  }

  const schemaIssues = validatePackCaseAgainstProfile(pack.sourceKind, raw, index);
  if (schemaIssues.length > 0) return { status: "invalid", index, caseName, issues: schemaIssues };

  // SAFETY: the value just passed the pack case profile (required
  // name/title/results/checks/expect, closed field set, catalog teeth).
  const caseValue = raw as unknown as JsonScenarioPackCase;
  const document = composeCaseDocument(pack, caseValue);

  const semanticIssues = scenarioSemanticIssues(document).map(casePointer(index));
  if (semanticIssues.length > 0) return { status: "invalid", index, caseName, issues: semanticIssues };

  const identity = buildScenarioIdentity({
    path: pack.path,
    sha256: pack.sha256,
    sourceKind: pack.sourceKind,
    meta: document.meta,
  });
  const compiled = compileCaseDocument({
    kind: "pack",
    caseName: caseValue.name,
    identity,
    document,
  });
  if (!compiled.ok) {
    return { status: "invalid", index, caseName, issues: compiled.issues.map(casePointer(index)) };
  }
  return { status: "compiled", index, caseName: caseValue.name, scenario: compiled.scenario };
}

function caseIndexOf(pack: LoadedJsonPack, name: string): number {
  // Names are unique (packDocumentIssues refuses duplicates), so one match exists.
  return pack.cases.findIndex((raw) => isRecord(raw) && raw["name"] === name);
}

/** The validate/run shared path: one file, one selected case, one definition. */
export function compileScenarioCase(input: CompileScenarioCaseInput): ScenarioCompileOutcome {
  const kind = documentKindOf(input.path);
  if (kind === null) {
    return { status: "usage-error", usage: scenarioUsage("unsupported-document", nonJsonSource(input.path)) };
  }

  if (kind === "single") {
    const selection = selectScenarioCase({
      documentKind: "single",
      ...(input.case === undefined ? {} : { case: input.case }),
    });
    if (!selection.ok) return { status: "usage-error", usage: selection.issue };

    const loaded = loadJsonScenario({ path: input.path });
    if (!loaded.ok) return { status: "invalid", issues: loaded.issues };

    const compiled = compileCaseDocument({
      kind: "single",
      caseName: null,
      identity: loaded.scenario.identity,
      document: loaded.scenario.document,
    });
    if (!compiled.ok) return { status: "invalid", issues: compiled.issues };
    return { status: "compiled", scenario: compiled.scenario };
  }

  const loaded = loadJsonScenarioPack({ path: input.path });
  if (!loaded.ok) return { status: "invalid", issues: loaded.issues };

  const documentIssues = packDocumentIssues(loaded.pack);
  if (documentIssues.length > 0) return { status: "invalid", issues: documentIssues };

  const selection = selectScenarioCase({
    documentKind: "pack",
    ...(input.case === undefined ? {} : { case: input.case }),
    caseNames: packCaseNames(loaded.pack),
  });
  if (!selection.ok) return { status: "usage-error", usage: selection.issue };

  const index = caseIndexOf(loaded.pack, selection.caseName ?? "");
  const entry = compilePackCaseAt(loaded.pack, index, loaded.pack.cases[index]);
  return entry.status === "compiled"
    ? { status: "compiled", scenario: entry.scenario }
    : { status: "invalid", issues: entry.issues };
}

/** Whole-pack build: every case is validated, so a broken sibling is visible. */
export function buildScenarioPack(input: { readonly path: string }): ScenarioPackBuildOutcome {
  const kind = documentKindOf(input.path);
  if (kind !== "pack") {
    const saw = kind === null ? "a non-JSON source" : "a single scenario";
    return {
      status: "usage-error",
      usage: scenarioUsage(
        "unsupported-document",
        "buildScenarioPack validates one *.pack.json, but " + JSON.stringify(input.path) + " is " + saw,
      ),
    };
  }

  const loaded = loadJsonScenarioPack({ path: input.path });
  if (!loaded.ok) return { status: "invalid", issues: loaded.issues };

  const documentIssues = packDocumentIssues(loaded.pack);
  if (documentIssues.length > 0) return { status: "invalid", issues: documentIssues };

  const cases = loaded.pack.cases.map((raw, index) => compilePackCaseAt(loaded.pack, index, raw));
  return {
    status: "built",
    build: {
      path: loaded.pack.path,
      sha256: loaded.pack.sha256,
      sourceKind: loaded.pack.sourceKind,
      reference: loaded.pack.reference,
      cases,
    },
  };
}

/** True only when every case compiled; the build gate reads this. */
export function packBuildOk(build: ScenarioPackBuild): boolean {
  return build.cases.every((entry) => entry.status === "compiled");
}
