import { ReleaseError } from "./errors.mjs";

/**
 * Internal project tokens that must never survive in public structured identities
 * (pi-workflow-simulator#121, #162).
 *
 * This module is the single source of truth for the four-token set and the fail-closed
 * structured scan that runs on every public-tree build. `scan-public-tree.mjs` consumes
 * the same list for its optional full-text `--include-internal-tokens` scan; prose
 * (`meta.title`, `source.rationale`, issue refs) stays out of both guards per #121/#125.
 */
export const INTERNAL_TOKENS = Object.freeze(["aether", "livingmemory", "pi-bookmark", "pi-inject"]);
export const INTERNAL_TOKEN_SOURCE = INTERNAL_TOKENS.join("|");
export const INTERNAL_TOKEN_PATTERN = new RegExp(INTERNAL_TOKEN_SOURCE, "i");

const CATALOG_PREFIX = "scenarios/catalog/";
const CATALOG_INDEX = "scenarios/catalog/catalog.index.json";

/** Every distinct internal token occurring in `value`, in first-seen order (case preserved). */
export function findInternalTokens(value) {
  if (typeof value !== "string") return [];
  const matches = value.match(new RegExp(INTERNAL_TOKEN_SOURCE, "gi"));
  if (matches === null) return [];
  const seen = new Set();
  const found = [];
  for (const match of matches) {
    const key = match.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    found.push(match);
  }
  return found;
}

function parseCatalogJson(path, buffer) {
  try {
    return JSON.parse(buffer.toString("utf8"));
  } catch (error) {
    throw new ReleaseError(
      "internal-token-scan-invalid",
      `${path} is not valid JSON during the internal-token scan: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function catalogKind(path) {
  const segments = path.split("/");
  if (segments.includes("teeth")) return "teeth";
  if (segments.includes("provenance")) return "provenance";
  return "document";
}

function arrayOf(value) {
  return Array.isArray(value) ? value : [];
}

function recordLeaks(leaks, path, field, value) {
  for (const token of findInternalTokens(value)) leaks.push({ path, field, token, value });
}

/**
 * Scan the structured identities of a public-tree file map (paths + catalog metadata
 * references) for forbidden internal tokens. Prose fields such as `meta.title`,
 * `source.rationale`, `reviewRef.issue` and `decisionRef` are not part of the scan; #121
 * assigns prose to #125.
 */
export function findStructuredTokenLeaks(files) {
  const leaks = [];
  const paths = [...files.keys()].sort();
  for (const path of paths) {
    for (const segment of path.split("/")) recordLeaks(leaks, path, "path", segment);
  }
  for (const path of paths) {
    if (!path.startsWith(CATALOG_PREFIX) || !path.endsWith(".json")) continue;
    const value = parseCatalogJson(path, files.get(path));
    if (path === CATALOG_INDEX) {
      for (const [index, row] of arrayOf(value?.scenarios).entries()) {
        recordLeaks(leaks, path, `scenarios[${index}].reference`, row?.reference);
        recordLeaks(leaks, path, `scenarios[${index}].case`, row?.case);
        recordLeaks(leaks, path, `scenarios[${index}].path`, row?.path);
      }
      continue;
    }
    const kind = catalogKind(path);
    if (kind === "teeth") {
      recordLeaks(leaks, path, "reference", value?.reference);
      recordLeaks(leaks, path, "caseName", value?.caseName);
      recordLeaks(leaks, path, "witnessPath", value?.witnessPath);
      continue;
    }
    if (kind === "provenance") {
      recordLeaks(leaks, path, "carrier", value?.carrier);
      recordLeaks(leaks, path, "target.path", value?.target?.path);
      for (const [index, documentPath] of arrayOf(value?.documents).entries()) {
        recordLeaks(leaks, path, `documents[${index}]`, documentPath);
      }
      continue;
    }
    recordLeaks(leaks, path, "meta.family", value?.meta?.family);
    recordLeaks(leaks, path, "meta.name", value?.meta?.name);
    recordLeaks(leaks, path, "meta.carrier", value?.meta?.carrier);
    recordLeaks(leaks, path, "target.path", value?.target?.path);
    for (const [index, entry] of arrayOf(value?.cases).entries()) {
      recordLeaks(leaks, path, `cases[${index}].name`, entry?.name);
    }
    for (const [index, control] of arrayOf(value?.teeth?.controls).entries()) {
      recordLeaks(leaks, path, `teeth.controls[${index}].scenario`, control?.scenario);
      recordLeaks(leaks, path, `teeth.controls[${index}].report`, control?.report);
    }
  }
  return leaks;
}

/** Throw `internal-token-leak` (fail-closed) when any structured field carries a token. */
export function assertNoStructuredTokenLeaks(files) {
  const leaks = findStructuredTokenLeaks(files);
  if (leaks.length === 0) return;
  const details = leaks.map(
    ({ path, field, token, value }) =>
      `${path} ${field} contains ${JSON.stringify(token)}: ${JSON.stringify(value)}`,
  );
  throw new ReleaseError(
    "internal-token-leak",
    `public tree still carries an internal token in ${leaks.length} structured field${
      leaks.length === 1 ? "" : "s"
    }; fix scripts/release/rename-map.json or the catalog before writing the tree`,
    details,
  );
}
