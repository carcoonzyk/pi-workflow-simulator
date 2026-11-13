/**
 * Ledger record validation: contract entries, exceptions, actionable baseline records
 * and reanchor claims (pi-workflow-simulator#91; mechanism ADR #89 sections 2-4).
 *
 * Each validator answers one question precisely, because the ticket requires a
 * *named* refusal per defect: a broad glob, an exception missing its owner, a baseline
 * line with no profile, a reanchor without evidence.
 */
import { diagnostic } from "./errors.mjs";
import { parseIdentity } from "./identity.mjs";
import { validateRuntimeProbe } from "./probe-schema.mjs";
import { isNonEmptyString, isPlainObject, rejectUnknownKeys, validateProfiles, validateStringList } from "./schema.mjs";

/**
 * @param {unknown} value
 * @param {string} where
 * @returns {{ ok: true, parsed: object } | { ok: false, diagnostics: object[] }}
 */
function validateIdentity(value, where) {
  if (typeof value !== "string") {
    return { ok: false, diagnostics: [diagnostic("REGISTRY_SCHEMA_INVALID", `${where}: identity must be a string`, { where })] };
  }
  if (value.includes("*")) {
    return {
      ok: false,
      diagnostics: [
        diagnostic("REGISTRY_BROAD_GLOB", `${where}: a glob or prefix is not a finding identity`, {
          where,
          identity: value,
          hint: "name one exact kind:module#symbol; a glob would whitelist findings that do not exist yet",
        }),
      ],
    };
  }
  try {
    return { ok: true, parsed: parseIdentity(value) };
  } catch (error) {
    return {
      ok: false,
      diagnostics: [
        diagnostic("REGISTRY_SCHEMA_INVALID", `${where}: not a valid finding identity`, {
          where,
          identity: value,
          reason: error instanceof Error ? error.message : String(error),
        }),
      ],
    };
  }
}

/**
 * @param {unknown} entry
 * @param {string} where
 * @param {boolean} withProfiles
 * @returns {{ ok: true, entry: object } | { ok: false, diagnostics: object[] }}
 */
function validateEntry(entry, where, withProfiles) {
  if (!isPlainObject(entry)) {
    return { ok: false, diagnostics: [diagnostic("REGISTRY_SCHEMA_INVALID", `${where} entries must be objects`, { where })] };
  }
  // An exception carries executable runtime evidence (#99); a public-contract entry is
  // audited by publication evidence instead, so the probe key belongs to the exception side.
  // #102: a public-contract entry binds the scan profile(s) it was reviewed for, exactly like
  // an exception does. Without it the legal categories skipped the profile check entirely, so a
  // single-profile review could silently become two-profile legality.
  const keys = withProfiles
    ? ["identity", "owner", "reason", "evidence", "reviewTrigger", "profiles", "expiresWhen", "runtimeProbe"]
    : ["identity", "evidence", "reviewTrigger", "profiles"];
  const diagnostics = rejectUnknownKeys(keys, entry, where);
  const identity = validateIdentity(entry.identity, where);
  if (identity.ok === false) diagnostics.push(...identity.diagnostics);
  const evidence = validateStringList(entry.evidence, `${where}.evidence`);
  if (evidence.ok === false) diagnostics.push(...evidence.diagnostics);
  if (!isNonEmptyString(entry.reviewTrigger)) {
    diagnostics.push(diagnostic("REGISTRY_SCHEMA_INVALID", `${where}: reviewTrigger is required`, { where, identity: entry.identity }));
  }
  /** @type {Record<string, unknown>} */
  const extra = {};
  if (withProfiles) {
    const missing = ["owner", "reason"].filter((key) => !isNonEmptyString(entry[key]));
    if (missing.length > 0) {
      diagnostics.push(
        diagnostic("REGISTRY_EXCEPTION_INCOMPLETE", `${where}: exception is missing ${missing.join(", ")}`, {
          where,
          identity: entry.identity,
          missing,
        }),
      );
    }
    const profiles = validateProfiles(entry.profiles, where);
    if (profiles.ok === false) {
      diagnostics.push(
        diagnostic("REGISTRY_EXCEPTION_INCOMPLETE", `${where}: exception must bind the scan profile(s) it covers`, {
          where,
          identity: entry.identity,
          missing: ["profiles"],
        }),
      );
    } else {
      extra.profiles = profiles.value;
    }
    if (entry.expiresWhen !== undefined && !isNonEmptyString(entry.expiresWhen)) {
      diagnostics.push(diagnostic("REGISTRY_SCHEMA_INVALID", `${where}: expiresWhen must be a non-empty string`, { where }));
    }
    // #99: an exception without an executable probe is exactly the permanent whitelist
    // #87 D4 forbids, so the missing field is an incomplete exception, never a default.
    if (entry.runtimeProbe === undefined) {
      diagnostics.push(
        diagnostic("REGISTRY_EXCEPTION_INCOMPLETE", `${where}: exception is missing runtimeProbe`, {
          where,
          identity: entry.identity,
          missing: ["runtimeProbe"],
        }),
      );
    } else {
      const probe = validateRuntimeProbe(entry.runtimeProbe, where);
      if (probe.ok === false) diagnostics.push(...probe.diagnostics);
      else extra.runtimeProbe = probe.value;
    }
    if (isNonEmptyString(entry.owner)) extra.owner = entry.owner;
    if (isNonEmptyString(entry.reason)) extra.reason = entry.reason;
    if (entry.expiresWhen !== undefined) extra.expiresWhen = entry.expiresWhen;
  } else {
    if (entry.profiles === undefined) {
      diagnostics.push(
        diagnostic("REGISTRY_SCHEMA_INVALID", `${where}: public-contract entry must declare \`profiles\` - the scan profile(s) it was reviewed for`, {
          where,
          identity: entry.identity,
          field: "profiles",
          hint: "the legal categories are profile-checked; without a declared profile set the entry would legalise every profile by omission",
        }),
      );
    } else {
      const profiles = validateProfiles(entry.profiles, where);
      if (profiles.ok === false) diagnostics.push(...profiles.diagnostics);
      else extra.profiles = profiles.value;
    }
  }
  if (diagnostics.length > 0) return { ok: false, diagnostics };
  return {
    ok: true,
    entry: {
      identity: entry.identity,
      kind: identity.parsed.kind,
      module: identity.parsed.module,
      symbol: identity.parsed.symbol,
      evidence: evidence.value,
      reviewTrigger: entry.reviewTrigger,
      ...extra,
    },
  };
}

/**
 * @param {unknown} value
 * @param {{ where: string, allowClassification: boolean }} options
 * @returns {{ ok: true, entries: object[] } | { ok: false, diagnostics: object[] }}
 */
export function validateEntryFile(value, options) {
  const { where, allowClassification } = options;
  if (!isPlainObject(value)) {
    return { ok: false, diagnostics: [diagnostic("REGISTRY_SCHEMA_INVALID", `${where} must be a JSON object`, { where })] };
  }
  const diagnostics = rejectUnknownKeys(["schemaVersion", "entries"], value, where);
  if (value.schemaVersion !== 1) {
    diagnostics.push(diagnostic("REGISTRY_SCHEMA_INVALID", `${where}.schemaVersion must be 1`, { where }));
  }
  if (!Array.isArray(value.entries)) {
    diagnostics.push(diagnostic("REGISTRY_SCHEMA_INVALID", `${where}.entries must be an array`, { where }));
    return { ok: false, diagnostics };
  }
  const entries = [];
  for (const entry of value.entries) {
    const validated = validateEntry(entry, where, allowClassification);
    if (validated.ok === false) diagnostics.push(...validated.diagnostics);
    else entries.push(validated.entry);
  }
  if (diagnostics.length > 0) return { ok: false, diagnostics };
  return { ok: true, entries };
}

const BASELINE_KEYS = ["identity", "classification", "owner", "reason", "profiles", "evidence"];

/**
 * @param {unknown} value
 * @param {string} where
 * @returns {{ ok: true, record: object } | { ok: false, diagnostics: object[] }}
 */
export function validateBaselineRecord(value, where) {
  if (!isPlainObject(value)) {
    return { ok: false, diagnostics: [diagnostic("REGISTRY_SCHEMA_INVALID", `${where}: baseline record must be an object`, { where })] };
  }
  const diagnostics = rejectUnknownKeys(BASELINE_KEYS, value, where);
  const identity = validateIdentity(value.identity, where);
  if (identity.ok === false) diagnostics.push(...identity.diagnostics);
  if (value.classification !== "actionable" && value.classification !== "unclassified") {
    diagnostics.push(
      diagnostic("REGISTRY_SCHEMA_INVALID", `${where}: classification must be 'actionable' or 'unclassified'`, {
        where,
        classification: value.classification,
      }),
    );
  }
  for (const key of ["owner", "reason"]) {
    if (!isNonEmptyString(value[key])) {
      diagnostics.push(diagnostic("REGISTRY_SCHEMA_INVALID", `${where}: ${key} is required`, { where, identity: value.identity }));
    }
  }
  const profiles = validateProfiles(value.profiles, where);
  if (profiles.ok === false) diagnostics.push(...profiles.diagnostics);
  if (value.evidence !== undefined && !validateStringList(value.evidence, `${where}.evidence`).ok) {
    diagnostics.push(diagnostic("REGISTRY_SCHEMA_INVALID", `${where}: evidence must be a non-empty string array when present`, { where }));
  }
  if (diagnostics.length > 0) return { ok: false, diagnostics };
  return {
    ok: true,
    record: {
      identity: value.identity,
      kind: identity.parsed.kind,
      module: identity.parsed.module,
      symbol: identity.parsed.symbol,
      classification: value.classification,
      owner: value.owner,
      reason: value.reason,
      profiles: profiles.value,
      ...(value.evidence === undefined ? {} : { evidence: value.evidence }),
      where,
    },
  };
}

const REANCHOR_KEYS = ["from", "to", "owner", "reason", "evidence", "fromCommit", "toCommit"];

/**
 * @param {unknown} value
 * @param {string} where
 * @returns {{ ok: true, record: object } | { ok: false, diagnostics: object[] }}
 */
export function validateReanchorRecord(value, where) {
  if (!isPlainObject(value)) {
    return { ok: false, diagnostics: [diagnostic("REGISTRY_SCHEMA_INVALID", `${where}: reanchor must be an object`, { where })] };
  }
  const diagnostics = rejectUnknownKeys(REANCHOR_KEYS, value, where);
  for (const key of ["from", "to"]) {
    const validated = validateIdentity(value[key], `${where}.${key}`);
    if (validated.ok === false) diagnostics.push(...validated.diagnostics);
  }
  for (const key of ["owner", "reason", "fromCommit", "toCommit"]) {
    if (!isNonEmptyString(value[key])) {
      diagnostics.push(diagnostic("REGISTRY_SCHEMA_INVALID", `${where}: ${key} is required`, { where }));
    }
  }
  const evidence = validateStringList(value.evidence, `${where}.evidence`);
  if (evidence.ok === false) diagnostics.push(...evidence.diagnostics);
  if (isNonEmptyString(value.from) && isNonEmptyString(value.to) && value.from === value.to) {
    diagnostics.push(diagnostic("REANCHOR_INVALID", `${where}: from and to are the same identity`, { where, identity: value.from }));
  }
  if (diagnostics.length > 0) return { ok: false, diagnostics };
  return {
    ok: true,
    record: {
      from: value.from,
      to: value.to,
      owner: value.owner,
      reason: value.reason,
      evidence: evidence.value,
      fromCommit: value.fromCommit,
      toCommit: value.toCommit,
      where,
    },
  };
}
