/**
 * Stable diagnostic codes for the export-surface guard (pi-workflow-simulator#91).
 *
 * The code set is the contract between the guard, the machine report and the
 * console summary: a reader must be able to tell "a new unused export appeared"
 * apart from "the tool could not run" without reading prose. Codes are grouped by
 * the question they answer, and every code is an *error* - this guard has no
 * warnings, because a warning is a finding nobody has to fix.
 *
 * Grouping:
 * - CENSUS_*   : the measurement itself is not trustworthy (tool, schema, inputs).
 * - REGISTRY_* : the review ledger is malformed, so no classification is possible.
 * - CONTRACT_* : the published surface is the thing that changed.
 * - BASELINE_* : the ledger's freeze signature or its external anchor is not usable.
 * - NEW_ and STALE_ and UNCLASSIFIED_ prefixes : the finding population moved
 *   against the ledger.
 * - REANCHOR_ prefix : a rename/move claim is not a legal one-to-one reanchor.
 */

/** @typedef {{ readonly summary: string }} ErrorCodeSpec */

/** @type {Readonly<Record<string, ErrorCodeSpec>>} */
export const ERROR_CODES = Object.freeze({
  CENSUS_TOOL_FAILURE: { summary: "knip could not be run, or its output could not be trusted" },
  CENSUS_SCHEMA_INVALID: { summary: "knip output parsed but does not match the report schema" },
  CENSUS_INPUT_CHANGED: { summary: "tool/version/config/profile fingerprint no longer matches the manifest" },
  CENSUS_BUILD_STATE_UNAVAILABLE: {
    summary: "the measurement tree was not prepared to the state the ledger declares, so no classification may run",
  },
  CENSUS_DUPLICATE_IDENTITY: { summary: "the same logical identity was reported twice in one profile" },
  REGISTRY_MISSING: { summary: "the classification ledger directory or its manifest is absent" },
  REGISTRY_SCHEMA_INVALID: { summary: "a ledger file is malformed (field, type or unknown key)" },
  REGISTRY_SHARD_MISSING: { summary: "the manifest declares a baseline shard that does not exist" },
  REGISTRY_SHARD_EXTRA: { summary: "a baseline shard exists that the manifest does not declare" },
  REGISTRY_SHARD_DUPLICATE: { summary: "the manifest declares the same baseline shard twice" },
  REGISTRY_SHARD_UNREAD: { summary: "a declared baseline shard was never visited by the loader (first-N read)" },
  REGISTRY_BROAD_GLOB: { summary: "a ledger entry uses a glob/prefix instead of one exact identity" },
  REGISTRY_DUPLICATE_CLASSIFICATION: { summary: "one identity is classified more than once" },
  REGISTRY_EXCEPTION_INCOMPLETE: {
    summary: "an exception lacks owner, reason, evidence, review trigger, profile or executable runtime probe",
  },
  CONTRACT_SURFACE_UNRESOLVED: { summary: "package.json exports do not resolve to any authored module" },
  CONTRACT_SURFACE_EXPANSION: { summary: "an unpublished contract-surface export must be audited into the ledger" },
  NEW_FINDING: { summary: "an identity is reported that the ledger does not declare anywhere" },
  NEW_PROFILE: { summary: "a declared identity gained a scan profile it was not reviewed for" },
  UNCLASSIFIED_FINDING: { summary: "the ledger declares this identity without a legal classification" },
  STALE_BASELINE: { summary: "an actionable baseline entry no longer matches any finding" },
  BASELINE_MUTATED: { summary: "the actionable baseline was added to or rewritten without a reviewed re-sign" },
  BASELINE_ANCHOR_UNAVAILABLE: {
    summary: "the base commit the actionable baseline is compared against cannot be resolved or read (fail closed, never HEAD)",
  },
  CENSUS_CHANGE_EVIDENCE_CHANGED: {
    summary: "a reviewed census re-freeze is signed against evidence whose bytes no longer match the manifest digest",
  },
  CENSUS_CHANGE_INCONSISTENT: {
    summary: "a reviewed census re-freeze contradicts the census or its own evidence (signature is a review record, never a whitelist)",
  },
  STALE_EXCEPTION: { summary: "an exception no longer matches any finding (permanent whitelist risk)" },
  STALE_EXCEPTION_CONSUMER: {
    summary: "an exception's registered runtime consumer set is not exactly the set the tree reaches it through",
  },
  EXCEPTION_PROBE_FAILED: { summary: "an exception's read-only runtime probe did not run, finish, or exit as declared" },
  PRODUCTION_CASCADE_EXPANSION: {
    summary: "an export whose only consumers the production census calls unused is not enrolled in manifest.productionCascade",
  },
  PRODUCTION_CASCADE_UNCONSUMED: { summary: "an enrolled production-cascade identity has no shipped consumer left" },
  PRODUCTION_CASCADE_CONSUMER_MISMATCH: { summary: "an enrolled production-cascade identity's derived consumer set differs from the ledger" },
  PRODUCTION_CASCADE_CONSUMER_SHIPPED: { summary: "an enrolled production-cascade identity has a consumer inside the production graph" },
  PRODUCTION_CASCADE_STALE: { summary: "an enrolled production-cascade identity is no longer reported by the census" },
  REANCHOR_INVALID: { summary: "a reanchor chain is not one-to-one and normalised" },
  REANCHOR_UNKNOWN_SOURCE: { summary: "a reanchor moves an identity that is not in the actionable baseline" },
  REANCHOR_OLD_PRESENT: { summary: "a reanchor claims a move while the old identity is still reported" },
  REANCHOR_NEW_ABSENT: { summary: "a reanchor claims a move while the new identity is not reported" },
  REANCHOR_PROFILE_EXPANSION: { summary: "a reanchor would widen the reviewed scan profile" },
  REANCHOR_NET_INCREASE: { summary: "a reanchor grew the actionable baseline (source record was not dropped)" },
  REANCHOR_NET_DECREASE: { summary: "a reanchor shrank the actionable baseline (a record vanished without its claim)" },
});

/** @type {ReadonlySet<string>} */
const CODE_SET = new Set(Object.keys(ERROR_CODES));

/**
 * Build one diagnostic.
 *
 * @param {string} code stable code, must exist in {@link ERROR_CODES}
 * @param {string} message one sentence an operator can act on
 * @param {Record<string, unknown>} [details] structured evidence (identity, profile, file...)
 * @returns {{ code: string, message: string } & Record<string, unknown>}
 */
export function diagnostic(code, message, details) {
  if (!CODE_SET.has(code)) throw new TypeError(`unknown export-surface diagnostic code: ${code}`);
  const base = { code, message };
  if (details === undefined) return base;
  for (const key of Object.keys(details)) {
    if (key === "code" || key === "message") continue;
    if (details[key] === undefined) continue;
    base[key] = details[key];
  }
  return base;
}

/**
 * Deterministic ordering so two runs over the same inputs produce the same report.
 * Sorting is by code first because the console summary is grouped by code.
 *
 * @param {readonly { code: string }[]} diagnostics
 */
export function sortDiagnostics(diagnostics) {
  return [...diagnostics].sort((left, right) => {
    if (left.code !== right.code) return left.code < right.code ? -1 : 1;
    const leftIdentity = typeof left.identity === "string" ? left.identity : "";
    const rightIdentity = typeof right.identity === "string" ? right.identity : "";
    if (leftIdentity !== rightIdentity) return leftIdentity < rightIdentity ? -1 : 1;
    const leftProfile = typeof left.profile === "string" ? left.profile : "";
    const rightProfile = typeof right.profile === "string" ? right.profile : "";
    if (leftProfile !== rightProfile) return leftProfile < rightProfile ? -1 : 1;
    if (left.message !== right.message) return left.message < right.message ? -1 : 1;
    return 0;
  });
}

/**
 * Count diagnostics by code, keeping only codes that were actually seen.
 *
 * @param {readonly { code: string }[]} diagnostics
 * @returns {Record<string, number>}
 */
export function countByCode(diagnostics) {
  /** @type {Record<string, number>} */
  const counts = {};
  for (const item of diagnostics) counts[item.code] = (counts[item.code] ?? 0) + 1;
  /** @type {Record<string, number>} */
  const sorted = {};
  for (const code of Object.keys(counts).sort()) sorted[code] = counts[code];
  return sorted;
}
