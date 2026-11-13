/**
 * The `production-cascade` classification (pi-workflow-simulator#101).
 *
 * ## The fact this exists for
 *
 * Two exports are declared in modules the production graph reaches, but their only
 * consumers are modules the *same* production census reports as **unused files**
 * (`src/dedupe/**`, `src/lifecycle/**` - not addressable through package.json#exports,
 * pi.extensions, bin or a script, so #100 refused to manufacture entry roots for them).
 * The guard already ignores those `files` findings; these two export findings are the same
 * measurement seen at export granularity.
 *
 * ## Why it is not an exception and not debt
 *
 * It is **derived, not asserted**: the guard recomputes the consumer set from the tree on
 * every run and refuses the classification when
 *
 * - the export has no shipped consumer at all (`PRODUCTION_CASCADE_UNCONSUMED`) - the
 *   negative control: an export nobody consumes can never be parked here;
 * - any consumer is *inside* the production graph (`..._CONSUMER_SHIPPED`) - then the
 *   export is genuinely shipped code and needs no classification;
 * - the tree's consumer set differs from the registered one (`..._CONSUMER_MISMATCH`) -
 *   so deleting a consumer retires the record instead of leaving it behind;
 * - the census no longer reports the identity (`..._STALE`) - the record dies with its
 *   finding.
 *
 * It is **frozen, one identity at a time**: a finding that satisfies the derivation but is
 * not registered is `PRODUCTION_CASCADE_EXPANSION`, so the class cannot grow by accident
 * or by adding a dead export next to a dead consumer. Widening it is a review, like
 * `public-contract.json`, never a default.
 *
 * It is **not legal**: the count is reported as `cascade` and excluded from both
 * `legal` and `actionable`, so "actionable = 0" cannot be reached by relabelling and
 * the legal population (contract + exceptions + vendor parity) does not inflate.
 */
import { buildImportGraph, consumersOf } from "./consumers-graph.mjs";
import { diagnostic } from "./errors.mjs";
import { parseIdentity } from "./identity.mjs";
import { isNonEmptyString, isPlainObject, rejectUnknownKeys, validateStringList } from "./schema.mjs";

const CASCADE_KEYS = ["owner", "reason", "reviewTrigger", "entries"];
const ENTRY_KEYS = ["identity", "consumers"];

/**
 * A consumer path must be a shipped module: the derivation only ever produces `src/`
 * paths, so a registered `test/` path is a claim the tree cannot support.
 *
 * @param {unknown} value
 */
function isShippedPath(value) {
  return isNonEmptyString(value) && !value.startsWith("/") && !value.includes("\\") && !value.split("/").includes("..") && value.startsWith("src/");
}

/**
 * Validate `manifest.productionCascade`. Closed schema: a permissive field here would be
 * a whitelist with extra steps (#87 D4).
 *
 * @param {unknown} value
 * @returns {{ ok: true, value: { owner: string, reason: string, reviewTrigger: string, entries: { identity: string, consumers: string[] }[] } } | { ok: false, diagnostics: object[] }}
 */
export function validateProductionCascade(value) {
  const where = "manifest.productionCascade";
  if (!isPlainObject(value)) {
    return { ok: false, diagnostics: [diagnostic("REGISTRY_SCHEMA_INVALID", `${where} must be an object`, { where })] };
  }
  const diagnostics = rejectUnknownKeys(CASCADE_KEYS, value, where);
  for (const key of ["owner", "reason", "reviewTrigger"]) {
    if (!isNonEmptyString(value[key])) {
      diagnostics.push(diagnostic("REGISTRY_SCHEMA_INVALID", `${where}.${key} is required`, { where, key }));
    }
  }
  if (!Array.isArray(value.entries)) {
    diagnostics.push(diagnostic("REGISTRY_SCHEMA_INVALID", `${where}.entries must be an array`, { where }));
    return { ok: false, diagnostics };
  }
  const entries = [];
  const seen = new Set();
  for (const entry of value.entries) {
    if (!isPlainObject(entry)) {
      diagnostics.push(diagnostic("REGISTRY_SCHEMA_INVALID", `${where}.entries items must be objects`, { where }));
      continue;
    }
    diagnostics.push(...rejectUnknownKeys(ENTRY_KEYS, entry, `${where}.entries`));
    if (typeof entry.identity !== "string") {
      diagnostics.push(diagnostic("REGISTRY_SCHEMA_INVALID", `${where}.entries.identity must be a string`, { where }));
      continue;
    }
    if (entry.identity.includes("*")) {
      diagnostics.push(
        diagnostic("REGISTRY_BROAD_GLOB", `${where}: a glob or prefix is not a finding identity`, {
          where,
          identity: entry.identity,
          hint: "name one exact kind:module#symbol; a glob would cover exports that do not exist yet",
        }),
      );
      continue;
    }
    try {
      parseIdentity(entry.identity);
    } catch (error) {
      diagnostics.push(
        diagnostic("REGISTRY_SCHEMA_INVALID", `${where}: not a valid finding identity`, {
          where,
          identity: entry.identity,
          reason: error instanceof Error ? error.message : String(error),
        }),
      );
      continue;
    }
    if (seen.has(entry.identity)) {
      diagnostics.push(diagnostic("REGISTRY_DUPLICATE_CLASSIFICATION", `${where}: identity is enrolled twice`, { where, identity: entry.identity }));
      continue;
    }
    seen.add(entry.identity);
    const consumers = validateStringList(entry.consumers, `${where}.entries.consumers`);
    if (consumers.ok === false) {
      diagnostics.push(...consumers.diagnostics);
      continue;
    }
    const unshipped = consumers.value.filter((consumer) => !isShippedPath(consumer));
    if (unshipped.length > 0) {
      diagnostics.push(
        diagnostic("REGISTRY_SCHEMA_INVALID", `${where}.entries.consumers must be shipped modules`, {
          where,
          identity: entry.identity,
          consumers: unshipped,
        }),
      );
      continue;
    }
    entries.push({ identity: entry.identity, consumers: [...consumers.value].sort() });
  }
  if (diagnostics.length > 0) return { ok: false, diagnostics };
  return { ok: true, value: { owner: value.owner, reason: value.reason, reviewTrigger: value.reviewTrigger, entries } };
}

/**
 * The derivation itself: does this finding's consumer set consist only of modules the
 * production census reports as unused files?
 *
 * @param {{ graph: object, unusedFiles: Set<string>, module: string, symbol: string, root: string }} input
 * @returns {{ ok: true, consumers: string[], evidence: object[] } | { ok: false, reason: "unconsumed" | "shipped-consumer", consumers: string[], shipped: string[] }}
 */
function derive(input) {
  const { consumers, evidence } = consumersOf({ root: input.root, graph: input.graph, module: input.module, symbol: input.symbol });
  if (consumers.length === 0) return { ok: false, reason: "unconsumed", consumers, shipped: [] };
  const shipped = consumers.filter((consumer) => !input.unusedFiles.has(consumer));
  if (shipped.length > 0) return { ok: false, reason: "shipped-consumer", consumers, shipped };
  return { ok: true, consumers, evidence };
}

/**
 * Load, derive and verify the production-cascade ledger.
 *
 * An absent `manifest.productionCascade` means the class does not exist for that tree: no
 * enrollment, no candidate - which is what every fixture that never opted in keeps getting.
 *
 * @param {{ root: string, manifest: object | null, findings: readonly object[], profiles: Record<string, object> }} input
 * @returns {{ ok: boolean, diagnostics: object[], records: Map<string, object>, candidates: Set<string>, derived: Map<string, string[]>, counts: { enrolled: number, candidates: number }, unusedFiles: string[] | null }}
 */
export function loadProductionCascade({ root, manifest, findings, profiles }) {
  const unusedFiles = profiles?.production?.unusedFiles ?? null;
  const empty = {
    ok: true,
    diagnostics: [],
    records: new Map(),
    candidates: new Set(),
    derived: new Map(),
    counts: { enrolled: 0, candidates: 0 },
    unusedFiles: unusedFiles === null ? null : [...unusedFiles].sort(),
  };
  const declared = manifest?.productionCascade;
  if (declared === undefined) return empty;
  // An unmeasured production profile is already a named census failure; deriving consumers
  // against a population that does not exist would invent a second, misleading one.
  if (unusedFiles === null) return { ...empty, ok: false };

  const graph = buildImportGraph({ root });
  const unused = new Set(unusedFiles);
  /** @type {object[]} */
  const diagnostics = [];
  /** @type {Map<string, object>} */
  const records = new Map();
  /** @type {Set<string>} */
  const candidates = new Set();
  /** @type {Map<string, string[]>} */
  const derived = new Map();
  const reported = new Set(findings.map((finding) => finding.identity));

  for (const entry of declared.entries) {
    const { kind, module, symbol } = parseIdentity(entry.identity);
    void kind;
    if (!reported.has(entry.identity)) {
      diagnostics.push(
        diagnostic("PRODUCTION_CASCADE_STALE", "enrolled production-cascade identity is no longer reported by the census", {
          identity: entry.identity,
          profiles: ["production"],
          hint: "delete the record in the same change that removes the finding",
        }),
      );
      continue;
    }
    const result = derive({ root, graph, unusedFiles: unused, module, symbol });
    derived.set(entry.identity, result.consumers);
    if (result.ok === false && result.reason === "unconsumed") {
      diagnostics.push(
        diagnostic("PRODUCTION_CASCADE_UNCONSUMED", "enrolled identity has no shipped consumer, so nothing keeps it alive", {
          identity: entry.identity,
          module,
          symbol,
          consumers: result.consumers,
          hint: "an export nobody consumes is dead code: delete it at its origin instead of enrolling it",
        }),
      );
      continue;
    }
    if (result.ok === false) {
      diagnostics.push(
        diagnostic("PRODUCTION_CASCADE_CONSUMER_SHIPPED", "a consumer is inside the production graph, so this export is shipped code", {
          identity: entry.identity,
          module,
          symbol,
          consumers: result.consumers,
          shipped: result.shipped,
          hint: "the production census reports this consumer as live, so the export needs no classification",
        }),
      );
      continue;
    }
    const registered = [...entry.consumers].sort();
    if (registered.join(",") !== result.consumers.join(",")) {
      diagnostics.push(
        diagnostic("PRODUCTION_CASCADE_CONSUMER_MISMATCH", "the tree's consumer set differs from the registered one", {
          identity: entry.identity,
          module,
          symbol,
          registered,
          actual: result.consumers,
          hint: "re-review the record: a vanished consumer retires it, a new one re-signs it",
        }),
      );
      continue;
    }
    records.set(entry.identity, { identity: entry.identity, module, symbol, consumers: result.consumers, evidence: result.evidence });
  }

  for (const finding of findings) {
    if (records.has(finding.identity)) continue;
    const result = derive({ root, graph, unusedFiles: unused, module: finding.module, symbol: finding.symbol });
    if (result.ok === false) continue;
    candidates.add(finding.identity);
    derived.set(finding.identity, result.consumers);
  }

  return {
    ok: diagnostics.length === 0,
    diagnostics,
    records,
    candidates,
    derived,
    counts: { enrolled: records.size, candidates: candidates.size },
    unusedFiles: [...unusedFiles].sort(),
  };
}

/**
 * Render the report section: the derivation is evidence, so it ships with the report.
 *
 * @param {ReturnType<typeof loadProductionCascade>} cascade
 */
export function productionCascadeReport(cascade) {
  return {
    ok: cascade.ok,
    enrolled: cascade.counts.enrolled,
    candidates: cascade.counts.candidates,
    unusedFiles: cascade.unusedFiles === null ? null : cascade.unusedFiles.length,
    records: [...cascade.records.values()]
      .map((record) => ({ identity: record.identity, module: record.module, symbol: record.symbol, consumers: [...record.consumers] }))
      .sort((left, right) => (left.identity < right.identity ? -1 : 1)),
  };
}
