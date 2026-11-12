/**
 * The pack JSON Schema, composed at runtime from the published base `$defs`
 * (contract #43 section 1, contract #38 section 1).
 *
 * A pack case shares `target`, `results` items, `checks` items, `expect`, control
 * steps and the teeth control shape with the single-scenario envelope, so those are
 * `$ref`s into `schemas/v2/scenario.base.schema.json` rather than a second copy
 * that can drift. Only the pack-specific parts are authored here: `meta`
 * (family/carrier) and the Carrier Case object with its closed field set.
 *
 * The envelope and the case are two validators on purpose. A case is validated on
 * its own so a broken case cannot invalidate its siblings (contract #43
 * acceptance), and the caller prefixes the resulting pointers with `/cases/<i>`
 * so one pointer still addresses the pack file.
 *
 * Published `schemas/v2/scenario.pack.*.json` files are deliberately *not* created
 * here: `schemas/v2/**` belongs to lane A1. This module is the single place the
 * pack schema exists today, and the composition keeps the base `$defs` as the one
 * source for every shared shape.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { Ajv2020, type AjvErrorObject } from "../json/deps.ts";
import type { ValidationIssue } from "../json/issues.ts";
import { schemaValidationIssues } from "../json/schema.ts";
import type { JsonScenarioSourceKind } from "../json/types.ts";
import { SCENARIO_OR_CASE_REFERENCE_PATTERN } from "./reference.ts";

const BASE_SCHEMA_URL = new URL("../../../schemas/v2/scenario.base.schema.json", import.meta.url);
/** The base schema's own `$id`, so `$ref`s resolve without a second registry. */
const BASE_ID = "https://pi-workflow-simulator.invalid/schemas/v2/scenario.base.schema.json";
const PACK_ID_BASE = "https://pi-workflow-simulator.invalid/schemas/v2";

function ref(name: string): string {
  return `${BASE_ID}#/$defs/${name}`;
}

interface Validator {
  readonly validate: (value: unknown) => boolean;
  readonly errors: () => readonly AjvErrorObject[] | null;
}

interface CompiledPackSchemas {
  readonly digest: string;
  readonly envelope: Validator;
  readonly case: Validator;
}

const CACHE = new Map<string, CompiledPackSchemas>();

/**
 * The two asset shapes the W9/oracle ruling leaves (contract #38 section 4,
 * superseded by comment 9655).
 *
 * A draft pack may name a machine path or a canonical package-relative POSIX path;
 * a catalog pack may only name an asset that travels inside `scenarios/catalog`
 * (contract #45 section 3), which is what keeps a published pack reproducible in a
 * different checkout. The runtime half - realpath containment, regular file, no
 * escaping symlink - is `compile/path.ts`, not a second dialect here.
 */
function assetPathSchema(sourceKind: JsonScenarioSourceKind): Record<string, unknown> {
  return sourceKind === "catalog"
    ? { $ref: ref("catalogAssetPath") }
    : { oneOf: [{ $ref: ref("absolutePath") }, { $ref: ref("packageRelativePath") }] };
}

/** Shared `$defs` for both validators: the per-case teeth evidence (contract #38 §5). */
function teethDefs(sourceKind: JsonScenarioSourceKind): Record<string, unknown> {
  return {
    packTeethControl: {
      type: "object",
      required: ["kind", "scenario", "report", "failedChecks"],
      properties: {
        kind: { enum: ["defect-reproduction", "mutation"] },
        scenario: { type: "string", pattern: SCENARIO_OR_CASE_REFERENCE_PATTERN },
        report: assetPathSchema(sourceKind),
        failedChecks: { type: "array", minItems: 1, items: { $ref: ref("nonEmptyText") } },
      },
      unevaluatedProperties: false,
    },
    packTeeth: {
      type: "object",
      required: ["controls"],
      properties: {
        controls: { type: "array", minItems: 1, items: { $ref: "#/$defs/packTeethControl" } },
      },
      unevaluatedProperties: false,
    },
  };
}

function packMetaSchema(sourceKind: JsonScenarioSourceKind): Record<string, unknown> {
  const catalog = sourceKind === "catalog";
  return {
    type: "object",
    required: catalog ? ["family", "carrier", "title", "source", "reviewRef"] : ["family", "carrier", "title"],
    properties: {
      family: { $ref: ref("family") },
      carrier: { $ref: ref("name") },
      title: { $ref: ref("nonEmptyText") },
      source: { $ref: ref(catalog ? "catalogSource" : "draftSource") },
      reviewRef: { $ref: ref("reviewRef") },
    },
    unevaluatedProperties: false,
  };
}

function envelopeSchema(sourceKind: JsonScenarioSourceKind): Record<string, unknown> {
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: `${PACK_ID_BASE}/scenario.pack.${sourceKind}.schema.json`,
    title: `JSON scenario pack contract v2 - ${sourceKind} profile`,
    type: "object",
    required: ["contractVersion", "meta", "target", "args", "cases"],
    properties: {
      contractVersion: { type: "integer", const: 2 },
      meta: { $ref: "#/$defs/packMeta" },
      target: {
        type: "object",
        required: ["path", "sha256"],
        properties: { path: assetPathSchema(sourceKind), sha256: { $ref: ref("sha256Hex") } },
        unevaluatedProperties: false,
      },
      args: { type: "object" },
      context: { $ref: ref("context") },
      // Items stay objects here: each case gets its own validator below, so a
      // broken case is reported at its own index instead of failing the pack.
      cases: { type: "array", minItems: 2, items: { type: "object" } },
    },
    unevaluatedProperties: false,
    $defs: { packMeta: packMetaSchema(sourceKind), ...teethDefs(sourceKind) },
  };
}

function caseSchema(sourceKind: JsonScenarioSourceKind): Record<string, unknown> {
  const catalog = sourceKind === "catalog";
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: `${PACK_ID_BASE}/scenario.pack.case.${sourceKind}.schema.json`,
    title: `JSON scenario pack carrier case - ${sourceKind} profile`,
    type: "object",
    required: catalog
      ? ["name", "title", "results", "checks", "expect", "teeth"]
      : ["name", "title", "results", "checks", "expect"],
    properties: {
      name: { $ref: ref("name") },
      title: { $ref: ref("nonEmptyText") },
      results: { type: "array", items: { $ref: ref("resultEntry") } },
      controls: { type: "array", items: { $ref: ref("controlStep") } },
      checks: { type: "array", minItems: 1, items: { $ref: ref("check") } },
      expect: { $ref: ref("expect") },
      teeth: { $ref: "#/$defs/packTeeth" },
    },
    // No target/args/context: a case may never override the pack's target binding.
    unevaluatedProperties: false,
    $defs: teethDefs(sourceKind),
  };
}

function readBaseSchema(): { bytes: Buffer; document: Record<string, unknown> } {
  const bytes = readFileSync(BASE_SCHEMA_URL);
  try {
    return { bytes, document: JSON.parse(bytes.toString("utf8")) as Record<string, unknown> };
  } catch (error) {
    // A malformed base schema is a repository defect, not a scenario refusal.
    throw new Error(`schemas/v2/scenario.base.schema.json is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function wrap(validate: (value: unknown) => boolean, errors: () => readonly AjvErrorObject[] | null): Validator {
  return { validate: (value) => validate(value) === true, errors };
}

function compile(sourceKind: JsonScenarioSourceKind, baseDocument: Record<string, unknown>, digest: string): CompiledPackSchemas {
  // strict: a typo in a keyword must fail loudly instead of widening the contract;
  // logger:false keeps Ajv off stdout.
  const ajv = new Ajv2020({ allErrors: true, strict: true, verbose: false, logger: false });
  ajv.addSchema(baseDocument);
  const envelope = ajv.compile(envelopeSchema(sourceKind));
  const carrierCase = ajv.compile(caseSchema(sourceKind));
  return {
    digest,
    envelope: wrap((value) => envelope(value) === true, () => envelope.errors ?? null),
    case: wrap((value) => carrierCase(value) === true, () => carrierCase.errors ?? null),
  };
}

function compiledPackSchemas(sourceKind: JsonScenarioSourceKind): CompiledPackSchemas {
  const base = readBaseSchema();
  const digest = createHash("sha256").update(base.bytes).digest("hex");
  const key = `${sourceKind}:${digest}`;
  const cached = CACHE.get(key);
  if (cached !== undefined) return cached;
  const compiled = compile(sourceKind, base.document, digest);
  CACHE.set(key, compiled);
  return compiled;
}

function issuesOf(validator: Validator, value: unknown): readonly ValidationIssue[] {
  if (validator.validate(value)) return [];
  return schemaValidationIssues(validator.errors() ?? []);
}

/** Whole-pack envelope refusals; empty means the pack may be inspected case by case. */
export function validatePackDocumentAgainstProfile(
  sourceKind: JsonScenarioSourceKind,
  document: unknown,
): readonly ValidationIssue[] {
  return issuesOf(compiledPackSchemas(sourceKind).envelope, document);
}

/** One case's refusals, addressed into the pack file (`/cases/<index>/...`). */
export function validatePackCaseAgainstProfile(
  sourceKind: JsonScenarioSourceKind,
  caseValue: unknown,
  index: number,
): readonly ValidationIssue[] {
  return issuesOf(compiledPackSchemas(sourceKind).case, caseValue).map((issue) => ({
    ...issue,
    // The case validator sees one case; the pointer must still address the pack.
    pointer: `/cases/${index}${issue.pointer}`,
  }));
}

/** Content address of the base schema this composition was compiled from. */
export function packSchemaDigest(sourceKind: JsonScenarioSourceKind): string {
  return createHash("sha256")
    .update(`${compiledPackSchemas(sourceKind).digest}\n`)
    .update(JSON.stringify(envelopeSchema(sourceKind)))
    .update(JSON.stringify(caseSchema(sourceKind)))
    .digest("hex");
}

/** Drops compiled validators; used by tests that must observe a fresh compile. */
export function clearPackSchemaCache(): void {
  CACHE.clear();
}
