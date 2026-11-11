/**
 * Compile-layer data types (lane A3, pi-workflow-simulator#52).
 *
 * A3 turns a validated v2 document into the *existing* {@link ScenarioDefinition}
 * shape, so the run continues through the already-measured Fake Launch /
 * runChecks / verdict pipeline instead of a second execution kernel. Three
 * contract sources feed these types and are never re-derived here:
 *
 * - contract #38 owns the single-scenario envelope (`schemas/v2`);
 * - contract #43 owns the Scenario Pack, the Carrier Case and the case reference
 *   grammar `<family>/<carrier>--<case.name>`;
 * - contract #42 owns the identity five-tuple a report may quote.
 *
 * A pack case shares the pack's `target`/`args`/`context` and contributes its own
 * `results`/`controls`/`checks`/`expect`/`teeth`; the composed document below is
 * exactly that combination, which is why it can be validated by the same pure
 * semantic layer A1 already built for single scenarios.
 */
import type { ScenarioDefinition } from "../../contracts/scenario.ts";
import type { PredicateId } from "../../predicates/types.ts";
import type { ValidationIssue } from "../json/issues.ts";
import type {
  JsonControlStep,
  JsonResultEntry,
  JsonScenarioCheck,
  JsonScenarioDocumentV2,
  JsonScenarioExpectation,
  JsonScenarioIdentityV2,
  JsonScenarioReviewRef,
  JsonScenarioSource,
  JsonScenarioTeeth,
} from "../json/types.ts";
import type { ScenarioUsageIssue } from "./usage.ts";

/** Pack metadata (contract #43 section 1): `carrier` replaces the single `name`. */
export interface JsonScenarioPackMeta {
  readonly family: string;
  readonly carrier: string;
  readonly title: string;
  readonly source?: JsonScenarioSource;
  readonly reviewRef?: JsonScenarioReviewRef;
}

/**
 * One Carrier Case (contract #43 section 1).
 *
 * A case may not carry `target`/`args`/`context`: overriding the target binding is
 * what makes two incidents look like one pack while simulating different scripts,
 * so the pack schema closes exactly those three fields.
 */
export interface JsonScenarioPackCase {
  readonly name: string;
  readonly title: string;
  readonly results: readonly JsonResultEntry[];
  readonly controls?: readonly JsonControlStep[];
  readonly checks: readonly JsonScenarioCheck[];
  readonly expect: JsonScenarioExpectation;
  readonly teeth?: JsonScenarioTeeth;
}

/** Everything one compile needs: the composed document plus its already-established identity. */
export interface CaseCompileInput {
  readonly kind: "single" | "pack";
  /** Pack case name; null for a single scenario (contract #43 section 2). */
  readonly caseName: string | null;
  readonly identity: JsonScenarioIdentityV2;
  readonly document: JsonScenarioDocumentV2;
}

/** A check's authored identity, kept beside the runnable closure (ReportV2 needs it). */
export interface CompiledCheckIdentity {
  readonly name: string;
  readonly predicate: PredicateId;
}

/** A compiled case: the definition the existing pipeline runs, plus its evidence identity. */
export interface CompiledScenarioCase {
  readonly kind: "single" | "pack";
  readonly caseName: string | null;
  readonly identity: JsonScenarioIdentityV2;
  /** The validated document the definition was compiled from (never re-read at run time). */
  readonly document: JsonScenarioDocumentV2;
  readonly definition: ScenarioDefinition;
  readonly checks: readonly CompiledCheckIdentity[];
  /** Contract #43 section 3 canonical digest over target/args/results/controls/checks/expect. */
  readonly exactCaseDigest: string;
}

/**
 * The dynamic classification of "may this case run?" (#45 section 2).
 *
 * - `compiled`: one definition is ready; a run may start.
 * - `usage-error`: the *call* is wrong (missing case, case on a single scenario,
 *   duplicated selection); nothing was read semantically. This is the exit-2
 *   class in the delivery contract, separate from a validation issue.
 * - `invalid`: the document was read and refused; the issues speak A1's vocabulary.
 */
export type ScenarioCompileOutcome =
  | { readonly status: "compiled"; readonly scenario: CompiledScenarioCase }
  | { readonly status: "usage-error"; readonly usage: ScenarioUsageIssue }
  | { readonly status: "invalid"; readonly issues: readonly ValidationIssue[] };

/** One case inside a whole-pack build; a broken case never hides behind a good one. */
export type PackCaseOutcome =
  | {
      readonly status: "compiled";
      readonly index: number;
      readonly caseName: string;
      readonly scenario: CompiledScenarioCase;
    }
  | {
      readonly status: "invalid";
      readonly index: number;
      readonly caseName: string | null;
      readonly issues: readonly ValidationIssue[];
    };

/**
 * A whole-pack build (contract #43 section 1: "build/promotion validates every
 * case"). A document-level defect never reaches this type - it is the `invalid`
 * outcome - so every entry below is a case that was really composed and judged.
 * Per-case defects stay on their own entry, which is what lets a selected case run
 * even while another case blocks the build.
 */
export interface ScenarioPackBuild {
  readonly path: string;
  readonly sha256: string;
  readonly sourceKind: JsonScenarioIdentityV2["sourceKind"];
  readonly reference: string;
  readonly cases: readonly PackCaseOutcome[];
}

export type ScenarioPackBuildOutcome =
  | { readonly status: "built"; readonly build: ScenarioPackBuild }
  | { readonly status: "usage-error"; readonly usage: ScenarioUsageIssue }
  | { readonly status: "invalid"; readonly issues: readonly ValidationIssue[] };
