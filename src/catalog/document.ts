/**
 * Catalog Index document validation (delivery contract #45 section 3).
 *
 * The index is a closed document with exactly one job: map a published reference to
 * a package-relative file and the digest that file had when the index was built.
 * Everything that would make it more than that is refused:
 *
 * - unknown fields (no `catalogVersion`, no per-entry notes);
 * - a path that is absolute, uses backslashes, contains an empty or dot-only
 *   segment, or points outside `scenarios/catalog`;
 * - a duplicate `reference` or a duplicate `path` - both make `catalogId`
 *   ambiguous, which contract #43 makes a hard failure rather than "first wins";
 * - a digest that is not a lowercase sha256.
 *
 * A `.pack.json` is admissible next to a `.scenario.json` because contract #43
 * makes Carrier Cases catalog evidence and the delivery surface addresses one with
 * `catalogId` + `case`; a `.scenario.json`-only index would leave `case`
 * unreachable for a catalog reference.
 */
import { join, normalize, sep } from "node:path";
import { isRecord, isSha256Hex } from "../contracts/primitives.ts";
import { SCENARIO_REFERENCE_PATTERN } from "../scenario/compile/reference.ts";
import { validationIssue, type ValidationIssue } from "../scenario/json/issues.ts";
import { CATALOG_SUBDIR, type CatalogIndex, type CatalogIndexEntry, type CatalogIndexParse } from "./types.ts";

/** Package-relative shape of one index path; documentation and a cheap pre-check. */
export const CATALOG_ENTRY_PATH_PATTERN = `^${CATALOG_SUBDIR}/(?:[A-Za-z0-9._-]+/)*[A-Za-z0-9._-]+\\.(?:scenario|pack)\\.json$`;

const REFERENCE = new RegExp(SCENARIO_REFERENCE_PATTERN, "u");
const ENTRY_FIELDS = ["reference", "path", "sha256"] as const;
const INDEX_FIELDS = ["indexVersion", "contractVersion", "scenarios"] as const;
const SEGMENT = /^[A-Za-z0-9._-]+$/u;

/** Every reason one entry path is not a package-relative catalog path. */
function entryPathIssues(path: unknown, pointer: string): readonly ValidationIssue[] {
  if (typeof path !== "string" || path === "") {
    return [validationIssue("invalid-path", "must be a non-empty package-relative path", pointer)];
  }
  if (path.includes("\\")) return [validationIssue("invalid-path", `must use POSIX separators, got "${path}"`, pointer)];
  if (path.startsWith("/")) return [validationIssue("invalid-path", `must be package-relative, got the absolute "${path}"`, pointer)];
  if (!path.startsWith(`${CATALOG_SUBDIR}/`)) {
    return [validationIssue("invalid-path", `must live under ${CATALOG_SUBDIR}/, got "${path}"`, pointer)];
  }
  if (!path.endsWith(".scenario.json") && !path.endsWith(".pack.json")) {
    return [validationIssue("invalid-path", `must end in .scenario.json or .pack.json, got "${path}"`, pointer)];
  }
  for (const segment of path.split("/")) {
    if (segment === "") return [validationIssue("invalid-path", `has an empty path segment: "${path}"`, pointer)];
    if (segment === "." || segment === "..") return [validationIssue("invalid-path", `has a "${segment}" path segment: "${path}"`, pointer)];
    if (!SEGMENT.test(segment)) return [validationIssue("invalid-path", `has an unsafe path segment "${segment}": "${path}"`, pointer)];
  }
  return [];
}

function entryIssues(value: unknown, index: number): readonly ValidationIssue[] {
  const pointer = `/scenarios/${index}`;
  if (!isRecord(value)) return [validationIssue("invalid-type", "every index entry must be an object", pointer)];
  const issues: ValidationIssue[] = [];
  const fields: readonly string[] = ENTRY_FIELDS;
  for (const key of Object.keys(value)) {
    if (!fields.includes(key)) issues.push(validationIssue("unknown-field", `"${key}" is not a catalog index entry field`, `${pointer}/${key}`));
  }
  const reference = value["reference"];
  if (typeof reference !== "string" || !REFERENCE.test(reference)) {
    issues.push(validationIssue("invalid-value", `reference must be <family>/<name> with kebab-case segments, got ${JSON.stringify(reference)}`, `${pointer}/reference`));
  }
  if (!isSha256Hex(value["sha256"])) {
    issues.push(validationIssue("invalid-value", "sha256 must be a lowercase sha256 hex digest", `${pointer}/sha256`));
  }
  issues.push(...entryPathIssues(value["path"], `${pointer}/path`));
  return issues;
}

/** Parses and validates one index document; the first broken entry does not hide the rest. */
export function parseCatalogIndex(value: unknown, indexPath: string): CatalogIndexParse {
  const issues: ValidationIssue[] = [];
  if (!isRecord(value)) return { ok: false, issues: [validationIssue("invalid-type", `${indexPath} must be a JSON object`, "")] };
  const fields: readonly string[] = INDEX_FIELDS;
  for (const key of Object.keys(value)) {
    if (!fields.includes(key)) issues.push(validationIssue("unknown-field", `"${key}" is not a catalog index field`, `/${key}`));
  }
  if (value["indexVersion"] !== 1) issues.push(validationIssue("invalid-value", "indexVersion must be 1", "/indexVersion"));
  if (value["contractVersion"] !== 2) issues.push(validationIssue("invalid-value", "contractVersion must be the JSON scenario contract version 2", "/contractVersion"));
  const scenarios = value["scenarios"];
  if (!Array.isArray(scenarios)) {
    issues.push(validationIssue("invalid-type", "scenarios must be an array", "/scenarios"));
    return { ok: false, issues };
  }
  scenarios.forEach((entry, index) => issues.push(...entryIssues(entry, index)));

  // SAFETY: the loop above refused every entry whose reference/path/sha256 is not a
  // well-formed string of the right shape, and `issues.length > 0` returns before the
  // cast is used, so the values below are exactly the three entry fields.
  const entries = scenarios.filter(isRecord) as unknown as readonly CatalogIndexEntry[];
  const seenReferences = new Map<string, number>();
  const seenPaths = new Map<string, number>();
  scenarios.forEach((entry, index) => {
    if (!isRecord(entry)) return;
    const reference = entry["reference"];
    if (typeof reference === "string") {
      const prior = seenReferences.get(reference);
      if (prior === undefined) seenReferences.set(reference, index);
      else issues.push(validationIssue("duplicate-selector", `reference "${reference}" is already registered by entry #${prior}`, `/scenarios/${index}/reference`));
    }
    const path = entry["path"];
    if (typeof path === "string") {
      const prior = seenPaths.get(path);
      if (prior === undefined) seenPaths.set(path, index);
      else issues.push(validationIssue("duplicate-selector", `path "${path}" is already registered by entry #${prior}`, `/scenarios/${index}/path`));
    }
  });

  if (issues.length > 0) return { ok: false, issues };
  return {
    ok: true,
    index: {
      indexVersion: 1,
      contractVersion: 2,
      scenarios: entries.map((entry) => ({ reference: entry.reference, path: entry.path, sha256: entry.sha256 })),
    },
  };
}

/** Absolute path of one entry; the caller has already accepted its shape. */
export function resolveEntryPath(packageRoot: string, entryPath: string): string {
  const resolved = normalize(join(packageRoot, ...entryPath.split("/")));
  const catalogPrefix = normalize(join(packageRoot, CATALOG_SUBDIR)) + sep;
  if (!resolved.startsWith(catalogPrefix)) {
    throw new TypeError(`${entryPath} resolves outside ${CATALOG_SUBDIR}: ${resolved}`);
  }
  return resolved;
}
