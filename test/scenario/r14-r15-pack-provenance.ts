/**
 * Carrier provenance metadata (lane C1b, pi-workflow-simulator#64).
 *
 * The re-anchor decision (pi-workflow-simulator#69, resolution comment 9688) needs
 * two facts per carrier that a reader must be able to *compute with*, not merely
 * read: the digest the carrier was authored against and the digest it pins today.
 * Both used to live in prose (`source.note`) plus, for R14, in the legacy TS module
 * - and C0 re-anchored that module, which left the authoring digest only in the
 * prose. A guard that scrapes prose is a guard that silently stops checking the day
 * the wording changes, so the digests are first-class metadata here:
 * `provenance/<carrier>.json`, shipped next to the carriers it describes.
 *
 * Why a sibling document and not a field inside the carrier: every carrier field is
 * closed by `schemas/v2/scenario.base.schema.json` (`unevaluatedProperties: false`
 * on `meta`, `source` and the envelope), so a new field is a schema change, and
 * `schemas/**` plus `src/**` are outside this lane's file domain (C1-BRIEF section
 * 6). This module is the single reader of that metadata: nothing else parses the
 * files, so the shape below is the one contract.
 *
 * The table in `r14-r15-pack.ts` keeps its own expectation (`authoredAt`) because a
 * metadata edit must not be able to move both sides of the comparison at once.
 */
import { existsSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { sha256Bytes } from "../../src/vendor/manifest.ts";
import { CATALOG_ROOT, ROOT, carrierTarget, packagePath, type AuthoringRecord, type MigrationLeg } from "./r14-r15-pack.ts";

/** The directory that holds one provenance document per carrier. */
export const PROVENANCE_DIRECTORY = join(CATALOG_ROOT, "provenance");

/** The R14 authoring bytes, frozen under `test/` so they never enter the package. */
export const AUTHORING_FIXTURE = join(ROOT, "test/scenario/fixtures/aether-wayfinder-loop.authoring-6dd0d016.js");
/** Real digest of those bytes, recomputed from Aether `9a91732` while authoring this lane. */
export const AUTHORING_FIXTURE_SHA256 = "6dd0d01633420b1665cdce75c1950b71020749989d9dff3b492cb87e1382699a";
/** The Aether digest the published catalog asset pins (bytes on disk, contract #42 section 1). */
export const PINNED_AETHER_SHA256 = "b6087b14ed69448ad6ed888f8ec631b323d2b1cf6d75fc9aaa0fe90c3c5e1191";
/** The LivingMemory digest the published catalog asset pins. */
export const PINNED_LIVINGMEMORY_SHA256 = "96a4cb51576bb7157ff963332826f5ee5ce2258742481ea35d209db0c08ec970";
/**
 * The digest the R15 legs were authored against, frozen here after the TypeScript
 * modules that used to record it were deleted (pi-workflow-simulator#68).
 *
 * It cannot be recomputed from anything: the authoring bytes are gone, which is
 * exactly why `authoring.recoverable` is false. Keeping the literal is the point -
 * the guard now compares the shipped metadata with a value the metadata cannot move,
 * instead of with a module that is no longer in the tree.
 */
export const AUTHORING_LIVINGMEMORY_SHA256 = "6d1af38fd02d4b730f20b5eff856afd5ba70a47714ff560919084c87336052c4";

/**
 * The legs whose authoring digest differs from the digest they pin: 12 carried R14
 * legs (6dd0d016... -> 7cde1786...) plus 13 R15 legs (6d1af38f... -> be697301...).
 * The five a5xx legs were authored against the pinned bytes and are not re-anchored.
 * A population that shrinks means the guard stopped resolving authoring digests.
 *
 * This is the **C1 population** - the legs whose anchors this carrier-level provenance
 * metadata describes. The two late R15 legs of #75 are counted separately below: one of
 * them was added under an older pin and is re-anchored too, so the carrier-wide total
 * is `RE_ANCHORED_LEGS_TOTAL`. Keeping the two numbers apart is deliberate: this file's
 * `authoring` block is per carrier (one anchor per carrier document), while a late leg
 * carries its own frozen anchor in the migration table. The two late R14 legs of #76
 * were authored at the pinned digest, so they add nothing to either population.
 */
export const RE_ANCHORED_LEGS = 25;

/**
 * Of the two late R15 legs (#75), how many were authored under a digest other than the
 * one they pin. `declared-zero-blockers-keeps-pass` was added by `a0dd87d` (pin
 * `8baa5bdf...`), `declared-blockers-still-repair` by `db168ba` (already `be697301...`).
 * Guarded - with the exact member name - by `test/scenario/r14-r15-late-leg-anchors.test.ts`.
 */
export const LATE_RE_ANCHORED_LEGS = 1;

/** Every re-anchored leg the family publishes: the C1 population plus the late ones. */
export const RE_ANCHORED_LEGS_TOTAL = RE_ANCHORED_LEGS + LATE_RE_ANCHORED_LEGS;

/** One carrier's metadata, exactly as `provenance/<carrier>.json` spells it. */
export interface CarrierProvenance {
  /** Package-relative location of the document this was read from. */
  readonly path: string;
  readonly carrier: string;
  readonly documents: readonly string[];
  readonly target: { readonly path: string; readonly sha256: string };
  readonly authoring: {
    readonly sha256: string;
    readonly recordedBy: AuthoringRecord;
    readonly recoverable: boolean;
    readonly evidence: string;
    readonly fixture?: string;
  };
  readonly decision: { readonly issue: string; readonly comment: number };
}

const SHA256 = /^[0-9a-f]{64}$/u;
const ISSUE = /^[A-Za-z0-9._-]+(?:[/][A-Za-z0-9._-]+)*#[1-9][0-9]*$/u;

function fail(carrier: string, message: string): never {
  throw new Error("provenance/" + carrier + ".json " + message);
}

function text(carrier: string, value: unknown, field: string): string {
  if (typeof value !== "string" || value.length === 0) fail(carrier, ": " + field + " must be a non-empty string");
  return value;
}

function object(carrier: string, value: unknown, field: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) fail(carrier, ": " + field + " must be an object");
  return value as Record<string, unknown>;
}

function oneOf<T extends string>(carrier: string, value: unknown, field: string, allowed: readonly T[]): T {
  if (typeof value !== "string" || !allowed.includes(value as T)) fail(carrier, ": " + field + " must be one of " + allowed.join("/"));
  return value as T;
}

/** Reads and structurally checks one carrier's metadata. Never fills in a default. */
export function readProvenance(carrier: string): CarrierProvenance {
  const path = join(PROVENANCE_DIRECTORY, carrier + ".json");
  if (!existsSync(path)) fail(carrier, "is missing: every carrier must record its authoring and pinned digests as machine-readable metadata");
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    fail(carrier, "is not valid JSON: " + (error instanceof Error ? error.message : String(error)));
  }
  const document = object(carrier, raw, "the document");
  if (document["provenanceVersion"] !== 1) fail(carrier, ": provenanceVersion must be 1");
  const declaredCarrier = text(carrier, document["carrier"], "carrier");
  if (declaredCarrier !== carrier) fail(carrier, ": carrier is " + JSON.stringify(declaredCarrier));
  const documents = document["documents"];
  if (!Array.isArray(documents) || documents.length === 0) fail(carrier, ": documents must be a non-empty array");
  const target = object(carrier, document["target"], "target");
  const authoring = object(carrier, document["authoring"], "authoring");
  const decision = object(carrier, document["decision"], "decision");
  const authoringSha = text(carrier, authoring["sha256"], "authoring.sha256");
  if (!SHA256.test(authoringSha)) fail(carrier, ": authoring.sha256 must be 64 lowercase hex characters");
  const recordedBy = oneOf(carrier, authoring["recordedBy"], "authoring.recordedBy", ["frozen-fixture", "ts-module", "pinned"] as const);
  if (typeof authoring["recoverable"] !== "boolean") fail(carrier, ": authoring.recoverable must be a boolean");
  const evidence = text(carrier, authoring["evidence"], "authoring.evidence");
  const issue = text(carrier, decision["issue"], "decision.issue");
  if (!ISSUE.test(issue)) fail(carrier, ": decision.issue must name an issue, saw " + JSON.stringify(issue));
  const comment = decision["comment"];
  if (typeof comment !== "number" || !Number.isInteger(comment) || comment < 1) fail(carrier, ": decision.comment must be a positive integer");
  const fixture = authoring["fixture"] === undefined ? undefined : text(carrier, authoring["fixture"], "authoring.fixture");
  if (recordedBy === "frozen-fixture" && fixture === undefined) fail(carrier, ": a frozen-fixture record must name the fixture that holds the bytes");
  return {
    path: relative(ROOT, path).split("\\").join("/"),
    carrier,
    documents: documents.map((entry, index) => text(carrier, entry, "documents[" + index + "]")),
    target: { path: text(carrier, target["path"], "target.path"), sha256: text(carrier, target["sha256"], "target.sha256") },
    authoring: { sha256: authoringSha, recordedBy, recoverable: authoring["recoverable"], evidence, ...(fixture === undefined ? {} : { fixture }) },
    decision: { issue, comment },
  };
}

/** One leg's carrier metadata, cross-checked against the table and the bytes on disk. */
export function carrierProvenance(leg: MigrationLeg): CarrierProvenance {
  const provenance = readProvenance(leg.carrier);
  const carrier = leg.carrier;
  if (provenance.authoring.recordedBy !== leg.authoredAt) {
    fail(carrier, ": authoring.recordedBy is " + provenance.authoring.recordedBy + ", the migration table expects " + leg.authoredAt);
  }
  const target = carrierTarget(leg);
  if (provenance.target.path !== target.path) fail(carrier, ": target.path is " + provenance.target.path + ", the carrier pins " + target.path);
  if (provenance.target.sha256 !== target.sha256) fail(carrier, ": target.sha256 is not the digest the carrier pins");
  const documentPath = relative(ROOT, leg.docPath).split("\\").join("/");
  if (!provenance.documents.includes(documentPath)) fail(carrier, ": documents does not list " + documentPath);
  switch (provenance.authoring.recordedBy) {
    case "frozen-fixture": {
      if (!existsSync(AUTHORING_FIXTURE)) fail(carrier, ": the frozen authoring fixture is missing at " + relative(ROOT, AUTHORING_FIXTURE));
      const digest = sha256Bytes(readFileSync(AUTHORING_FIXTURE));
      if (digest !== provenance.authoring.sha256) fail(carrier, ": authoring.sha256 is " + provenance.authoring.sha256 + ", the frozen bytes hash to " + digest);
      if (provenance.authoring.recoverable !== true) fail(carrier, ": frozen authoring bytes are recoverable");
      break;
    }
    case "ts-module":
      if (AUTHORING_LIVINGMEMORY_SHA256 !== provenance.authoring.sha256) {
        fail(carrier, ": authoring.sha256 is not the recorded authoring digest (" + AUTHORING_LIVINGMEMORY_SHA256 + ")");
      }
      if (provenance.authoring.recoverable !== false) fail(carrier, ": the authoring bytes are gone, so they are not recoverable");
      break;
    case "pinned":
      if (provenance.authoring.sha256 !== target.sha256) fail(carrier, ": a pinned-authored leg's authoring digest must be the digest it pins");
      break;
  }
  return provenance;
}

// `authoringBinding()` lived here: it handed the deleted #69 authoring-time replay the
// bytes that replay had to read. With the TypeScript legs gone (C5) nothing can
// replay the authoring bytes, so the function had no caller left. What survives is
// the machine-readable record it consumed - `authoring.recordedBy`/`sha256`/
// `recoverable`, guarded above - plus the frozen result table in
// `docs/evidence/C/r14-r15-migration.md` §2.
