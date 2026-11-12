/**
 * The `report-missing` carrier census (pi-workflow-simulator#66 a552 leg, #74
 * delivery leg).
 *
 * #30 (comment 9499) asks the JSON catalog for three things; the third is an
 * **independent report-missing scenario** that executes the refusal branch. Two
 * published targets carry that branch - `targets/wayfinder-loop.js` and
 * `targets/lm-delivery-loop.js` - so the condition is one *leg per carrier*: a case
 * the corpus replay runs, a witness that collapses the criterion, and a receipt that
 * is a real rerun of that witness.
 *
 * #66 shipped the a552 leg and left the second carrier's branch unexecuted: C7 round 1
 * (N1) found `reportMissing()` in `lm-delivery-loop.js` had no case at all, so
 * breaking it turned nothing red. #74 closes that with the entry below.
 *
 * Why a table and not five more constants in the test file: the table *is* the
 * census. `report-missing-carrier.test.ts` measures every entry, and
 * `r14-r15-pack-contract.test.ts` reconciles each pack's published case names
 * against `ALL_LEGS \u222a REPORT_MISSING_LEGS` in both directions - so a published
 * `report-missing` case with no row, or a row with no case, reds by name instead of
 * quietly shrinking the domain.
 */
import { readFileSync } from "node:fs";
import { PACKAGE_ROOT } from "../../src/catalog/index.ts";
import type { JsonScenarioTeeth } from "../../src/scenario/json/types.ts";
import { packagePath, productLocator } from "./r14-r15-pack.ts";

export const REPORT_MISSING_CASE = "report-missing";

/** One carrier that publishes the refusal branch, plus the facts its leg must pin. */
export interface ReportMissingLeg {
  /** Carrier name (`meta.carrier` of the pack). */
  readonly carrier: string;
  /** Repo-relative POSIX path of the pack that publishes the case. */
  readonly document: string;
  /** Launch key of the worker stage in this carrier's trajectory. */
  readonly workKey: string;
  /** Launch key of the reviewer stage: the one whose receipt is mismatched. */
  readonly reviewKey: string;
  /** The report path the review was *bound* to (the round that ran). */
  readonly boundReportPath: string;
  /** The report path the receipt actually names (another round). */
  readonly receivedReportPath: string;
  /** Catalog reference of the mutation witness. */
  readonly witnessReference: string;
  /** Repo-relative POSIX path of the witness document. */
  readonly witnessDocument: string;
  /** Repo-relative POSIX path of the teeth receipt. */
  readonly receiptDocument: string;
  /**
   * The downstream launch-key prefixes this leg must pin at zero after the refusal.
   *
   * `fix` is the loop's own repair stage, so the zero is a live claim on both carriers.
   * `integrate` is not a stage of either loop today: on this carrier's leg the zero is a
   * landmine, not evidence of current behaviour, and the *exhaustive* no-downstream claim
   * is the `launch.sequence` pin to the exact two launches (asserted below).
   */
  readonly downstreamPrefixes: readonly string[];
  /** The construction ticket the receipt cites as its decision. */
  readonly decisionRef: string;
  /** The ticket that added this leg: a5's third condition is per carrier. */
  readonly introducedBy: string;
}

/**
 * Both carriers, in the order the family publishes them.
 *
 * The livingmemory leg is deliberately *the same trajectory* as the a552 one: the
 * evidence root, run tag and lane key come from that pack's own `args`, so the only
 * difference between the two legs is which target produced the refusal.
 */
export const REPORT_MISSING_LEGS: readonly ReportMissingLeg[] = [
  {
    carrier: "wayfinder-a552",
    document: "scenarios/catalog/workflow-verdict-routing/wayfinder-a552.pack.json",
    workKey: "work-A0-pgclean-w2a-a552-v1-R0",
    reviewKey: "review-A0-pgclean-w2a-a552-v1-R0",
    boundReportPath: "/mnt/tmp/tmp/a552/A0/reports/review-round-0.md",
    receivedReportPath: "/mnt/tmp/tmp/a552/A0/reports/review-round-1.md",
    witnessReference: "workflow-verdict-routing/wayfinder-a552-mut-report-missing",
    witnessDocument: "scenarios/catalog/workflow-verdict-routing/witnesses/wayfinder-a552-mut-report-missing.scenario.json",
    receiptDocument: "scenarios/catalog/workflow-verdict-routing/teeth/wayfinder-a552--report-missing.json",
    // The a552 leg shipped with the repair zero only (#66); its published bytes are untouched here.
    downstreamPrefixes: ["fix"],
    decisionRef: "pi-workflow-simulator#66",
    introducedBy: "pi-workflow-simulator#66",
  },
  {
    carrier: "delivery",
    document: "scenarios/catalog/workflow-verdict-routing/delivery.pack.json",
    workKey: "work-A0-d1-v1-R0",
    reviewKey: "review-A0-d1-v1-R0",
    boundReportPath: "/mnt/tmp/evidence/r15/A0/reports/review-round-0.md",
    receivedReportPath: "/mnt/tmp/evidence/r15/A0/reports/review-round-1.md",
    witnessReference: "workflow-verdict-routing/delivery-mut-report-missing",
    witnessDocument: "scenarios/catalog/workflow-verdict-routing/witnesses/delivery-mut-report-missing.scenario.json",
    receiptDocument: "scenarios/catalog/workflow-verdict-routing/teeth/delivery--report-missing.json",
    downstreamPrefixes: ["fix", "integrate"],
    decisionRef: "pi-workflow-simulator#74",
    introducedBy: "pi-workflow-simulator#74",
  },
];

export interface PublishedCheck {
  readonly name: string;
  readonly predicate: string;
  readonly with: Record<string, unknown>;
}

export interface PublishedResult {
  readonly when: { readonly key: string };
  readonly return: Record<string, unknown>;
}

export interface PublishedCase {
  readonly name: string;
  readonly title: string;
  readonly results: readonly PublishedResult[];
  readonly checks: readonly PublishedCheck[];
  readonly expect: { readonly verdict: string; readonly failedChecks?: readonly string[] };
  readonly teeth: JsonScenarioTeeth;
}

export interface PublishedPack {
  readonly meta: { readonly family: string; readonly carrier: string; readonly title: string };
  readonly target: { readonly path: string; readonly sha256: string };
  readonly args: unknown;
  readonly cases: readonly PublishedCase[];
}

export interface PublishedWitness {
  readonly meta: { readonly name: string };
  readonly target: { readonly path: string; readonly sha256: string };
  readonly args: unknown;
  readonly results: readonly PublishedResult[];
  readonly checks: readonly PublishedCheck[];
  readonly expect: { readonly verdict: string; readonly failedChecks?: readonly string[] };
  readonly teeth: JsonScenarioTeeth;
  readonly reviewRef?: { readonly issue?: unknown; readonly comment?: unknown };
}

export interface TeethControl {
  readonly kind: string;
  readonly scenario: string;
  readonly report: string;
  readonly failedChecks: readonly string[];
}

export function readPublished<T>(relativeOrAbsolute: string): T {
  return JSON.parse(readFileSync(packagePath(relativeOrAbsolute), "utf8")) as T;
}

export function carrierPackOf(leg: ReportMissingLeg): PublishedPack {
  return readPublished<PublishedPack>(leg.document);
}

/** The published case, or `undefined` when the pack does not carry this leg (#74's defect). */
export function publishedCaseOf(leg: ReportMissingLeg): PublishedCase | undefined {
  return carrierPackOf(leg).cases.find((entry) => entry.name === REPORT_MISSING_CASE);
}

/** The same lookup, but a missing case is a failure with a name rather than an empty run. */
export function requirePublishedCase(leg: ReportMissingLeg): PublishedCase {
  const found = publishedCaseOf(leg);
  if (found === undefined) {
    throw new Error(
      leg.document + " publishes no case named '" + REPORT_MISSING_CASE + "': " + leg.introducedBy +
        " requires an independent report-missing leg on this carrier, otherwise its REPORT_MISSING branch is unreachable code",
    );
  }
  return found;
}

/** The teeth control the case declares, or `undefined` when it declares none. */
export function teethControlOf(leg: ReportMissingLeg): TeethControl | undefined {
  const control = requirePublishedCase(leg).teeth.controls?.[0];
  return control as TeethControl | undefined;
}

/** The witness document the published control names, resolved the way the product resolves it. */
export function publishedWitnessOf(leg: ReportMissingLeg): { readonly witness: PublishedWitness; readonly path: string } {
  const control = teethControlOf(leg);
  if (control === undefined) {
    throw new Error(leg.carrier + ": the case publishes no teeth control, so nothing proves the refusal is falsifiable");
  }
  const resolved = productLocator()(control.scenario);
  if (resolved === null) throw new Error("no catalog or candidate document publishes the teeth reference " + control.scenario);
  const path = (resolved as { path: string }).path;
  return { witness: readPublished<PublishedWitness>(path), path };
}

/** The receipt the control names, as published bytes. */
export function receiptOf(leg: ReportMissingLeg): Record<string, unknown> {
  return readPublished<Record<string, unknown>>(leg.receiptDocument);
}

/** A package-root-relative form of an absolute path inside this checkout. */
export function packageRelative(absolute: string): string {
  return absolute.slice(PACKAGE_ROOT.length + 1).split("\\").join("/");
}
