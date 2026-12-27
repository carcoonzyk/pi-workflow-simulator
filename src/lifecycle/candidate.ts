import { buildScenarioPack } from "../scenario/compile/build.ts";
import { loadJsonScenarioPack, packCaseNames, packDocumentIssues } from "../scenario/compile/pack.ts";
import { packCaseReference } from "../scenario/compile/reference.ts";
import { documentKindOf } from "../scenario/compile/selection.ts";
import { loadJsonScenario } from "../scenario/json/load.ts";
import type { ValidationIssue } from "../scenario/json/issues.ts";
import type { JsonScenarioReviewRef, JsonScenarioTeeth } from "../scenario/json/types.ts";
import { granted, refused } from "./refusal.ts";
import type { CandidateDocument, DocumentTeeth, LifecycleResult } from "./types.ts";

/**
 * Loading one candidate (lifecycle #40 section 1; contract #38 section 5; contract
 * #43 section 4).
 *
 * Both formats are read through the loaders that own them - A1 for a single
 * scenario, A3's pack build for a pack - so "the candidate satisfies the catalog
 * profile" is the same judgement `validate` and `run` make, not a second one
 * invented here. The catalog profile is what makes `source`, `teeth` and
 * `reviewRef` mandatory: a candidate with nothing to reproduce and nobody to review
 * it is not promotable evidence.
 *
 * A pack is judged **as a whole**: every case must compile, because a pack moves as
 * one file and publishing it would publish its broken sibling too.
 */
function describe(issues: readonly ValidationIssue[]): string {
  return issues.map((issue) => `${issue.code} ${issue.pointer}: ${issue.message}`).join("; ");
}

function teethOf(document: { readonly teeth?: JsonScenarioTeeth }, caseName: string | null): DocumentTeeth {
  return { caseName, teeth: document.teeth ?? { controls: [] } };
}

function loadSingle(path: string): LifecycleResult<CandidateDocument> {
  const loaded = loadJsonScenario({ path });
  if (!loaded.ok) return refused({ code: "candidate-invalid", message: describe(loaded.issues), path });
  const { identity, document, bytes } = loaded.scenario;
  if (identity.sourceKind !== "catalog") {
    return refused({
      code: "candidate-not-catalog-profile",
      message: `${path} is validated under the "${identity.sourceKind}" profile; only a catalog-profile document can be promoted`,
      path,
    });
  }
  const reviewRef: JsonScenarioReviewRef | undefined = document.reviewRef;
  if (reviewRef === undefined) {
    return refused({ code: "candidate-invalid", message: "the catalog profile requires reviewRef; nothing in this document points at a review", path });
  }
  return granted({
    kind: "single",
    path: identity.path,
    family: document.meta.family,
    reference: identity.reference,
    caseReferences: [identity.reference],
    sha256: identity.sha256,
    bytes,
    reviewRef,
    teeth: [teethOf(document, null)],
    fileName: `${document.meta.name}.scenario.json`,
  });
}

function loadPack(path: string): LifecycleResult<CandidateDocument> {
  const loaded = loadJsonScenarioPack({ path });
  if (!loaded.ok) return refused({ code: "candidate-invalid", message: describe(loaded.issues), path });
  const pack = loaded.pack;
  if (pack.sourceKind !== "catalog") {
    return refused({
      code: "candidate-not-catalog-profile",
      message: `${path} is validated under the "${pack.sourceKind}" profile; only a catalog-profile pack can be promoted`,
      path,
    });
  }
  const structural = packDocumentIssues(pack);
  if (structural.length > 0) return refused({ code: "candidate-invalid", message: describe(structural), path });

  const built = buildScenarioPack({ path });
  if (built.status === "usage-error") {
    return refused({ code: "candidate-invalid", message: `${built.usage.code}: ${built.usage.message}`, path });
  }
  if (built.status === "invalid") return refused({ code: "candidate-invalid", message: describe(built.issues), path });
  if (built.build.sha256 !== pack.sha256) {
    return refused({ code: "candidate-invalid", message: `${path} changed between the snapshot and the pack build`, path });
  }
  const broken = built.build.cases.filter((entry) => entry.status === "invalid");
  if (broken.length > 0) {
    const issues = broken.flatMap((entry) => (entry.status === "invalid" ? entry.issues : []));
    return refused({ code: "candidate-invalid", message: describe(issues), path });
  }
  const reviewRef: JsonScenarioReviewRef | undefined = pack.meta.reviewRef;
  if (reviewRef === undefined) {
    return refused({ code: "candidate-invalid", message: "the catalog profile requires reviewRef on the pack meta", path });
  }
  const teeth: DocumentTeeth[] = [];
  for (const entry of built.build.cases) {
    if (entry.status === "compiled") teeth.push(teethOf(entry.scenario.document, entry.caseName));
  }
  const names = packCaseNames(pack);
  return granted({
    kind: "pack",
    path: pack.path,
    family: pack.meta.family,
    reference: pack.reference,
    caseReferences: names.map((caseName) => packCaseReference(pack.meta.family, pack.meta.carrier, caseName)),
    sha256: pack.sha256,
    bytes: pack.bytes,
    reviewRef,
    teeth,
    fileName: `${pack.meta.carrier}.pack.json`,
  });
}

/** One candidate document, already validated under the catalog profile. */
export function loadCandidateDocument(path: string): LifecycleResult<CandidateDocument> {
  const kind = documentKindOf(path);
  if (kind === "pack") return loadPack(path);
  if (kind === "single") return loadSingle(path);
  return refused({ code: "candidate-invalid", message: `${path} is neither *.scenario.json nor *.pack.json`, path });
}
