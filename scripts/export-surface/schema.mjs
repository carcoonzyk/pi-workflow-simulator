/**
 * Ledger schema primitives and manifest validation
 * (pi-workflow-simulator#91; mechanism ADR #89 section 2).
 *
 * The registry is the review fact source, so every field it can carry is validated and
 * nothing else is accepted. An unknown key is an error, because a misspelt `owner`
 * must not silently become an entry nobody owns.
 */
import { validateCensusBuild } from "./build-state.mjs";
import { diagnostic } from "./errors.mjs";
import { GOVERNED_KINDS, PROFILES, parseIdentity } from "./identity.mjs";

/** @param {unknown} value */
export function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** @param {unknown} value */
export function isNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

/** @param {unknown} value */
function isHexDigest(value) {
  return typeof value === "string" && /^[0-9a-f]{64}$/u.test(value);
}

/**
 * A repository-relative POSIX path that cannot escape the root.
 *
 * @param {unknown} value
 */
function isRelativePosixPath(value) {
  if (!isNonEmptyString(value)) return false;
  if (value.startsWith("/") || value.includes("\\")) return false;
  return !value.split("/").includes("..");
}

/**
 * @param {readonly string[]} allowed
 * @param {Record<string, unknown>} value
 * @param {string} where
 * @returns {object[]}
 */
export function rejectUnknownKeys(allowed, value, where) {
  return Object.keys(value)
    .filter((key) => !allowed.includes(key))
    .map((key) =>
      diagnostic("REGISTRY_SCHEMA_INVALID", `unknown key '${key}' in ${where}`, { where, key, allowedKeys: allowed }),
    );
}

/**
 * @param {unknown} value
 * @param {string} where
 * @param {{ allowEmpty?: boolean }} [options]
 * @returns {{ ok: true, value: string[] } | { ok: false, diagnostics: object[] }}
 */
export function validateStringList(value, where, options = {}) {
  const allowEmpty = options.allowEmpty === true;
  if (!Array.isArray(value) || (!allowEmpty && value.length === 0)) {
    return { ok: false, diagnostics: [diagnostic("REGISTRY_SCHEMA_INVALID", `${where} must be a non-empty string array`, { where })] };
  }
  if (value.some((item) => !isNonEmptyString(item))) {
    return { ok: false, diagnostics: [diagnostic("REGISTRY_SCHEMA_INVALID", `${where} must contain only non-empty strings`, { where })] };
  }
  return { ok: true, value: [...value] };
}

/**
 * @param {unknown} value
 * @param {string} where
 * @returns {{ ok: true, value: string[] } | { ok: false, diagnostics: object[] }}
 */
export function validateProfiles(value, where) {
  if (!Array.isArray(value) || value.length === 0) {
    return { ok: false, diagnostics: [diagnostic("REGISTRY_SCHEMA_INVALID", `${where}: profiles must be a non-empty array`, { where })] };
  }
  const unknown = value.filter((item) => !PROFILES.includes(item));
  if (unknown.length > 0) {
    return {
      ok: false,
      diagnostics: [
        diagnostic("REGISTRY_SCHEMA_INVALID", `${where}: unknown scan profile`, { where, profiles: unknown, knownProfiles: PROFILES }),
      ],
    };
  }
  return { ok: true, value: [...new Set(value)].sort() };
}

const MANIFEST_KEYS = [
  "schemaVersion",
  "knipVersion",
  "issueKinds",
  "profiles",
  "commandFingerprint",
  "censusBuild",
  "inputs",
  "baselineShards",
  "baselinePopulation",
  "baselineReview",
  "vendorParity",
  "censusChange",
  "productionCascade",
];

/**
 * @param {unknown} value
 * @returns {{ ok: true, manifest: object } | { ok: false, diagnostics: object[] }}
 */
export function validateManifest(value) {
  if (!isPlainObject(value)) {
    return { ok: false, diagnostics: [diagnostic("REGISTRY_SCHEMA_INVALID", "manifest must be a JSON object", { where: "manifest" })] };
  }
  const diagnostics = rejectUnknownKeys(MANIFEST_KEYS, value, "manifest");
  if (value.schemaVersion !== 1) {
    diagnostics.push(diagnostic("REGISTRY_SCHEMA_INVALID", "manifest.schemaVersion must be 1", { where: "manifest", schemaVersion: value.schemaVersion }));
  }
  if (!isNonEmptyString(value.knipVersion)) {
    diagnostics.push(diagnostic("REGISTRY_SCHEMA_INVALID", "manifest.knipVersion must be the exact local knip version", { where: "manifest" }));
  }
  const kinds = validateStringList(value.issueKinds, "manifest.issueKinds");
  if (kinds.ok && JSON.stringify(kinds.value) !== JSON.stringify(GOVERNED_KINDS)) {
    diagnostics.push(
      diagnostic("REGISTRY_SCHEMA_INVALID", "manifest.issueKinds must be exactly the governed kinds in order", {
        where: "manifest",
        declared: kinds.value,
        expected: GOVERNED_KINDS,
      }),
    );
  }
  const profiles = validateProfiles(value.profiles, "manifest.profiles");
  if (profiles.ok && JSON.stringify(profiles.value) !== JSON.stringify([...PROFILES].sort())) {
    diagnostics.push(
      diagnostic("REGISTRY_SCHEMA_INVALID", "manifest.profiles must declare both scan profiles", {
        where: "manifest",
        declared: profiles.value,
        expected: PROFILES,
      }),
    );
  }
  if (!isHexDigest(value.commandFingerprint)) {
    diagnostics.push(diagnostic("REGISTRY_SCHEMA_INVALID", "manifest.commandFingerprint must be a sha256 digest", { where: "manifest" }));
  }
  if (!isPlainObject(value.inputs) || Object.keys(value.inputs).length === 0) {
    diagnostics.push(diagnostic("REGISTRY_SCHEMA_INVALID", "manifest.inputs must bind at least one input file", { where: "manifest" }));
  } else {
    for (const [file, digestValue] of Object.entries(value.inputs)) {
      if (!isRelativePosixPath(file)) {
        diagnostics.push(diagnostic("REGISTRY_SCHEMA_INVALID", `manifest.inputs key is not a relative POSIX path: ${file}`, { where: "manifest", input: file }));
      }
      if (!isHexDigest(digestValue)) {
        diagnostics.push(diagnostic("REGISTRY_SCHEMA_INVALID", `manifest.inputs digest is not sha256: ${file}`, { where: "manifest", input: file }));
      }
    }
  }
  const shards = validateStringList(value.baselineShards, "manifest.baselineShards", { allowEmpty: true });
  if (shards.ok) {
    for (const shard of shards.value) {
      if (!isRelativePosixPath(shard) || !shard.startsWith("baseline/") || !shard.endsWith(".jsonl")) {
        diagnostics.push(
          diagnostic("REGISTRY_SCHEMA_INVALID", `manifest.baselineShards entry must be baseline/*.jsonl: ${shard}`, { where: "manifest", shard }),
        );
      }
    }
  }
  // #100: the ledger must state how the measurement tree is prepared. Without it the census
  // population depends on whether the caller happened to build first (measured 57 vs 75 at
  // the same commit), so a missing contract is a schema error rather than a silent skip.
  if (value.censusBuild === undefined) {
    diagnostics.push(
      diagnostic("REGISTRY_SCHEMA_INVALID", "manifest.censusBuild must declare the canonical census build state", { where: "manifest" }),
    );
  } else {
    diagnostics.push(...validateCensusBuild(value.censusBuild));
  }
  if (value.baselinePopulation !== undefined) diagnostics.push(...validateBaselinePopulation(value.baselinePopulation));
  if (value.baselineReview !== undefined) diagnostics.push(...validateBaselineReview(value.baselineReview));
  if (value.vendorParity !== undefined) diagnostics.push(...validateVendorParity(value.vendorParity));
  if (value.censusChange !== undefined) diagnostics.push(...validateCensusChange(value.censusChange));
  if (diagnostics.length > 0) return { ok: false, diagnostics };
  return { ok: true, manifest: value };
}

/**
 * The signed freeze: the count and digest of the actionable lines. Without it the ledger
 * has no upper bound, so a new finding could be frozen as debt by writing one line
 * (ADR #89 section 4: "new finding, even added in the same change, still fails").
 *
 * @param {unknown} value
 * @returns {object[]}
 */
function validateBaselinePopulation(value) {
  const where = "manifest.baselinePopulation";
  if (!isPlainObject(value)) return [diagnostic("REGISTRY_SCHEMA_INVALID", `${where} must be an object`, { where })];
  const diagnostics = rejectUnknownKeys(["count", "digest"], value, where);
  if (!Number.isInteger(value.count) || value.count < 0) {
    diagnostics.push(diagnostic("REGISTRY_SCHEMA_INVALID", `${where}.count must be a non-negative integer`, { where, count: value.count }));
  }
  if (!isHexDigest(value.digest)) {
    diagnostics.push(diagnostic("REGISTRY_SCHEMA_INVALID", `${where}.digest must be a sha256 digest`, { where }));
  }
  return diagnostics;
}

/**
 * When the baseline is re-reviewed. A per-record trigger would be 575 copies of one
 * sentence, so the freeze states it once and the guard requires it.
 *
 * @param {unknown} value
 * @returns {object[]}
 */
function validateBaselineReview(value) {
  const where = "manifest.baselineReview";
  if (!isPlainObject(value)) return [diagnostic("REGISTRY_SCHEMA_INVALID", `${where} must be an object`, { where })];
  const diagnostics = rejectUnknownKeys(["owner", "reviewTrigger"], value, where);
  for (const key of ["owner", "reviewTrigger"]) {
    if (!isNonEmptyString(value[key])) {
      diagnostics.push(diagnostic("REGISTRY_SCHEMA_INVALID", `${where}.${key} is required`, { where, key }));
    }
  }
  return diagnostics;
}

/**
 * Vendor parity is derived from an existing ADR/manifest, never authored as a list of
 * finding identities, so it is declared as a directory prefix with its evidence.
 *
 * @param {unknown} value
 * @returns {object[]}
 */
function validateVendorParity(value) {
  const where = "manifest.vendorParity";
  if (!Array.isArray(value)) return [diagnostic("REGISTRY_SCHEMA_INVALID", `${where} must be an array`, { where })];
  const diagnostics = [];
  for (const entry of value) {
    if (!isPlainObject(entry)) {
      diagnostics.push(diagnostic("REGISTRY_SCHEMA_INVALID", `${where} entries must be objects`, { where }));
      continue;
    }
    diagnostics.push(...rejectUnknownKeys(["modulePrefix", "evidence", "reviewTrigger", "profiles"], entry, where));
    if (!isNonEmptyString(entry.modulePrefix) || !entry.modulePrefix.endsWith("/")) {
      diagnostics.push(diagnostic("REGISTRY_SCHEMA_INVALID", `${where}.modulePrefix must be a directory prefix ending with '/'`, { where }));
    }
    if (!validateStringList(entry.evidence, `${where}.evidence`).ok) {
      diagnostics.push(diagnostic("REGISTRY_SCHEMA_INVALID", `${where}.evidence must name the ADR/manifest that derives parity`, { where }));
    }
    if (!isNonEmptyString(entry.reviewTrigger)) {
      diagnostics.push(diagnostic("REGISTRY_SCHEMA_INVALID", `${where}.reviewTrigger is required`, { where }));
    }
    // #102: parity is a derived class, so the profile binding is declared once per prefix
    // instead of 55 times per identity. The diff still checks every derived identity against it.
    if (entry.profiles === undefined) {
      diagnostics.push(
        diagnostic("REGISTRY_SCHEMA_INVALID", `${where}.profiles must bind the scan profile(s) the derived prefix covers`, {
          where,
          field: "profiles",
          hint: "vendor parity is profile-checked; one declaration per modulePrefix replaces one per derived identity",
        }),
      );
    } else {
      const profiles = validateProfiles(entry.profiles, where);
      for (const item of profiles.diagnostics ?? []) diagnostics.push(item);
    }
  }
  return diagnostics;
}

const CENSUS_CHANGE_KEYS = [
  "ticket",
  "baseRef",
  "rawDigests",
  "reviewedAdditions",
  "reviewedRemovals",
  "migrations",
  "evidence",
  "owner",
  "reason",
  "reviewTrigger",
];

/**
 * The reviewed census re-freeze (pi-workflow-simulator#98, ADR #89 section 5).
 *
 * A census *input* change moves the identity set itself, so the anchor ratchet would call
 * every newly visible finding new debt and the re-freeze could never be signed. This is
 * the signature: it names, identity by identity, what the re-freeze reviewed, and it is
 * bound by digest to the three-way-diff evidence. The schema is closed, because a
 * permissive signature field would be a whitelist with extra steps.
 *
 * @param {unknown} value
 * @returns {object[]}
 */
function validateCensusChange(value) {
  const where = "manifest.censusChange";
  if (!isPlainObject(value)) return [diagnostic("REGISTRY_SCHEMA_INVALID", `${where} must be an object`, { where })];
  const diagnostics = rejectUnknownKeys(CENSUS_CHANGE_KEYS, value, where);
  const bad = (field) => diagnostics.push(diagnostic("REGISTRY_SCHEMA_INVALID", `${where}.${field} is invalid`, { where, field }));
  if (!isNonEmptyString(value.ticket)) bad("ticket");
  if (typeof value.baseRef !== "string" || !/^[0-9a-f]{40}$/u.test(value.baseRef)) bad("baseRef");
  if (!isPlainObject(value.rawDigests)) bad("rawDigests");
  else {
    for (const [side, profile] of [["old", "default"], ["old", "production"], ["new", "default"], ["new", "production"]]) {
      const digest = value.rawDigests[side];
      if (!isPlainObject(digest) || !isHexDigest(digest[profile])) bad(`rawDigests.${side}.${profile}`);
    }
    diagnostics.push(...rejectUnknownKeys(["old", "new"], value.rawDigests, `${where}.rawDigests`));
  }
  for (const field of ["reviewedAdditions", "reviewedRemovals"]) {
    const identities = value[field];
    if (!Array.isArray(identities)) {
      bad(field);
      continue;
    }
    const seen = new Set();
    for (const identity of identities) {
      let parsed = false;
      try {
        parseIdentity(identity);
        parsed = true;
      } catch {
        parsed = false;
      }
      if (!parsed) {
        diagnostics.push(diagnostic("REGISTRY_SCHEMA_INVALID", `${where}.${field} holds a non-identity: ${String(identity)}`, { where, identity }));
        continue;
      }
      if (seen.has(identity)) {
        diagnostics.push(diagnostic("REGISTRY_SCHEMA_INVALID", `${where}.${field} names the same identity twice: ${identity}`, { where, identity }));
      }
      seen.add(identity);
    }
  }
  if (!Array.isArray(value.migrations)) bad("migrations");
  else {
    for (const migration of value.migrations) {
      if (!isPlainObject(migration)) {
        bad("migrations");
        continue;
      }
      diagnostics.push(...rejectUnknownKeys(["identity", "from", "to"], migration, `${where}.migrations`));
      try {
        parseIdentity(migration.identity);
      } catch {
        diagnostics.push(diagnostic("REGISTRY_SCHEMA_INVALID", `${where}.migrations holds a non-identity`, { where, identity: migration.identity }));
      }
      const from = validateProfiles(migration.from, `${where}.migrations.from`);
      const to = validateProfiles(migration.to, `${where}.migrations.to`);
      if (from.ok && to.ok && from.value.join("+") === to.value.join("+")) bad("migrations.from/to");
    }
  }
  if (!Array.isArray(value.evidence) || value.evidence.length === 0) bad("evidence");
  else {
    const seenPaths = new Set();
    for (const item of value.evidence) {
      if (!isPlainObject(item) || !isRelativePosixPath(item.path) || !item.path.endsWith(".json") || !isHexDigest(item.sha256)) {
        bad("evidence");
        continue;
      }
      diagnostics.push(...rejectUnknownKeys(["path", "sha256"], item, `${where}.evidence`));
      if (seenPaths.has(item.path)) {
        diagnostics.push(diagnostic("REGISTRY_SCHEMA_INVALID", `${where}.evidence names the same file twice: ${item.path}`, { where, file: item.path }));
      }
      seenPaths.add(item.path);
    }
  }
  for (const field of ["owner", "reason", "reviewTrigger"]) {
    if (!isNonEmptyString(value[field])) bad(field);
  }
  return diagnostics;
}
