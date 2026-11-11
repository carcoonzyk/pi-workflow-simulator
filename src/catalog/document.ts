/**
 * Catalog Index document validation (map #37 / contract #43 section 2).
 *
 * The index answers exactly one question per row - "which file, and which case" -
 * and everything that would make it more than that is refused:
 *
 * - unknown fields (no `catalogVersion`, no per-entry notes);
 * - a missing `case`: contract #43 makes it a required field, because a pack row
 *   without one names a file that can never be simulated;
 * - a path that is absolute, uses backslashes, contains an empty or dot-only
 *   segment, or points outside `scenarios/catalog`;
 * - a duplicate **effective reference** or a duplicate **path+case**: both make
 *   `catalogId` ambiguous, which contract #43 makes a hard failure rather than
 *   "first wins";
 * - a digest that is not a lowercase sha256.
 *
 * A `.pack.json` is admissible next to a `.scenario.json` because contract #43
 * makes Carrier Cases catalog evidence and addresses one with
 * `<family>/<carrier>--<case>`; the earlier `.scenario.json`-only wording in
 * contract #45 section 3 is the clause #43 revises.
 */
import { join, normalize, sep } from "node:path";
import { isRecord, isSha256Hex } from "../contracts/primitives.ts";
import { SCENARIO_REFERENCE_PATTERN, packCaseReference, parseCaseReference } from "../scenario/compile/reference.ts";
import { validationIssue, type ValidationIssue } from "../scenario/json/issues.ts";
import { CATALOG_SUBDIR, isPackPath, type CatalogIndex, type CatalogIndexEntry, type CatalogIndexParse } from "./types.ts";

/** Package-relative shape of one index path; documentation and a cheap pre-check. */
export const CATALOG_ENTRY_PATH_PATTERN = `^${CATALOG_SUBDIR}/(?:[A-Za-z0-9._-]+/)*[A-Za-z0-9._-]+\\.(?:scenario|pack)\\.json$`;

const REFERENCE = new RegExp(SCENARIO_REFERENCE_PATTERN, "u");
const CASE_NAME = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;
const ENTRY_FIELDS = ["reference", "path", "sha256", "case"] as const;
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

/**
 * The reference one row really addresses.
 *
 * A single scenario's row *is* its reference; a pack row is
 * `<family>/<carrier>--<case>`, spelled by A3's `packCaseReference` so this module
 * owns no second `--` grammar.
 */
export function effectiveReference(entry: Pick<CatalogIndexEntry, "reference" | "path" | "case">): string {
  if (!isPackPath(entry.path)) return entry.reference;
  const parsed = parseCaseReference(entry.reference);
  // SAFETY: `reference` passed the scenario-reference grammar above, so the parse is a
  // single-scenario reference whose carrier segment is the pack's carrier.
  return parsed.ok ? packCaseReference(parsed.reference.family, parsed.reference.carrier, entry.case) : `${entry.reference}--${entry.case}`;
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
  const referenceOk = typeof reference === "string" && REFERENCE.test(reference);
  if (!referenceOk) {
    issues.push(validationIssue("invalid-value", `reference must be <family>/<name> with kebab-case segments, got ${JSON.stringify(reference)}`, `${pointer}/reference`));
  }
  if (!isSha256Hex(value["sha256"])) {
    issues.push(validationIssue("invalid-value", "sha256 must be a lowercase sha256 hex digest", `${pointer}/sha256`));
  }
  issues.push(...entryPathIssues(value["path"], `${pointer}/path`));

  const caseName = value["case"];
  if (caseName === undefined) {
    issues.push(validationIssue("missing-required", "every index entry must name the case it selects (case)", `${pointer}/case`));
  } else if (typeof caseName !== "string" || !CASE_NAME.test(caseName)) {
    issues.push(validationIssue("invalid-value", `case must be a kebab-case case name, got ${JSON.stringify(caseName)}`, `${pointer}/case`));
  } else if (referenceOk && typeof value["path"] === "string" && !isPackPath(value["path"])) {
    // A single scenario is exactly one case, and that case is its own name.
    const name = String(reference).slice(String(reference).indexOf("/") + 1);
    if (caseName !== name) {
      issues.push(
        validationIssue("invalid-value", `a .scenario.json is one scenario, so case must be its name "${name}", got "${caseName}"`, `${pointer}/case`),
      );
    }
  }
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

  // SAFETY: every entry above was refused unless reference/path/sha256/case are
  // well-formed, and `issues.length > 0` returns before these values are used.
  const entries = scenarios.filter(isRecord) as unknown as readonly CatalogIndexEntry[];
  const seenEffective = new Map<string, number>();
  const seenPathCase = new Map<string, number>();
  scenarios.forEach((raw, index) => {
    if (!isRecord(raw)) return;
    const reference = raw["reference"];
    const path = raw["path"];
    const caseName = raw["case"];
    if (typeof reference !== "string" || typeof path !== "string" || typeof caseName !== "string") return;

    const effective = effectiveReference({ reference, path, case: caseName });
    const priorEffective = seenEffective.get(effective);
    if (priorEffective === undefined) seenEffective.set(effective, index);
    else {
      issues.push(
        validationIssue("duplicate-selector", `reference "${effective}" is already registered by entry #${priorEffective}`, `/scenarios/${index}/case`),
      );
    }

    // Two rows for one file+case would make the run's content identity ambiguous even
    // when their references differ.
    const pathCase = `${path}\u0000${caseName}`;
    const priorPathCase = seenPathCase.get(pathCase);
    if (priorPathCase === undefined) seenPathCase.set(pathCase, index);
    else {
      issues.push(
        validationIssue("duplicate-selector", `path "${path}" already registers case "${caseName}" in entry #${priorPathCase}`, `/scenarios/${index}/case`),
      );
    }
  });

  if (issues.length > 0) return { ok: false, issues };
  return {
    ok: true,
    index: {
      indexVersion: 1,
      contractVersion: 2,
      scenarios: entries.map((entry) => ({ reference: entry.reference, path: entry.path, sha256: entry.sha256, case: entry.case })),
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
