/**
 * The single package-root-relative asset resolver (W9/oracle ruling, #38 comment
 * 9655; construction ticket #63).
 *
 * Why this module exists at all: a shipped catalog travels with the package
 * (contract #45 section 3), so a `target.path` or `teeth.controls[].report` that
 * names a machine path is unreproducible in every other checkout. The ruling
 * therefore replaced "absolute only" with two shapes and one rule:
 *
 * - a **draft** may use an absolute path or a canonical package-relative POSIX
 *   path (containment root: the package);
 * - a **candidate or catalog** document may only reference an asset under
 *   `scenarios/catalog/` (containment root: the real catalog directory).
 *
 * Everything the shape promises is re-checked here at *runtime*, not merely in the
 * schema, because a schema cannot see symlinks, missing files or a directory that
 * escapes through a link: the resolved file and the containment root are both
 * realpath'd and compared with `path.relative`, and the result must be a regular
 * file. A lexical prefix test would accept `scenarios/catalog/../../etc/passwd`
 * and a link named inside the catalog would pass it as well.
 *
 * This deliberately does **not** reuse `src/preflight/target.ts`'s document-dir
 * relative helper: that would change meaning when a candidate is promoted into the
 * catalog, which contract #40 forbids (promotion must not change what is simulated).
 */
import { isAbsolute, relative, resolve, sep } from "node:path";
import { realpathSync, statSync } from "node:fs";
import { dirname, basename, join } from "node:path";
import { validationIssue, type ValidationIssue } from "../json/issues.ts";

/** The directory whose children are the three scenario profiles. */
const SCENARIOS_DIRECTORY = "scenarios";
/** The published catalog subdirectory; the only namespace a shipped document may name. */
const CATALOG_DIRECTORY = "scenarios/catalog";

const PROFILE_DIRECTORIES: readonly string[] = ["drafts", "candidates", "catalog"];
const SEGMENT = /^[A-Za-z0-9._-]+$/u;

/** The two profiles that resolve differently (draft wider, catalog narrower). */
export type AssetProfile = "draft" | "catalog";

/**
 * The package root implied by a scenario document's realpath.
 *
 * A scenario only has a package root when it lives under
 * `scenarios/{drafts,candidates,catalog}` - the same derivation
 * `deriveScenarioProfile` uses, so the profile and the root can never disagree.
 */
export function packageRootOf(scenarioPath: string): string | null {
  let current = dirname(scenarioPath);
  for (;;) {
    if (basename(current) === SCENARIOS_DIRECTORY) {
      const below = relative(current, dirname(scenarioPath));
      const first = below.split(sep)[0];
      return first !== undefined && PROFILE_DIRECTORIES.includes(first) ? dirname(current) : null;
    }
    const parent = dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

interface AssetPathProblem {
  readonly code: "invalid-path" | "unreadable-source" | "invalid-value";
  readonly message: string;
}

/**
 * Every reason a value is not a canonical package-relative POSIX path.
 *
 * Internal to the resolver below (pi-workflow-simulator#95, scenario-helper wave): the
 * grammar is measured through {@link resolveAssetPath}, which turns each reason into a
 * named `invalid-path` problem a caller can branch on.
 */
function packageRelativePathProblems(value: string): readonly string[] {
  if (value === "") return ["must be a non-empty path"];
  if (value.includes("\\")) return ["must use POSIX separators instead of backslashes"];
  if (value.startsWith("/")) return ["must be package-relative, not an absolute path"];
  const problems: string[] = [];
  for (const segment of value.split("/")) {
    if (segment === "") problems.push("has an empty path segment");
    else if (segment === "." || segment === "..") problems.push("has a \"" + segment + "\" path segment");
    else if (!SEGMENT.test(segment)) problems.push("has an unsafe path segment \"" + segment + "\"");
  }
  return problems;
}

/** A resolved asset: the realpath that was proven to exist inside its containment root. */
interface ResolvedAsset {
  readonly absolute: string;
  readonly containmentRoot: string;
}

export type AssetResolution =
  | { readonly ok: true; readonly asset: ResolvedAsset }
  | { readonly ok: false; readonly problems: readonly AssetPathProblem[] };

function refuse(code: AssetPathProblem["code"], message: string): AssetResolution {
  return { ok: false, problems: [{ code, message }] };
}

/** True only when `candidate` really lives below `root` (never a string prefix test). */
function contained(root: string, candidate: string): boolean {
  const rel = relative(root, candidate);
  return rel !== "" && rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel);
}

/** Realpath plus regular-file check; a directory, a link to a directory or a gap is refused. */
function realRegularFile(path: string, label: string): { readonly ok: true; readonly real: string } | { readonly ok: false; readonly problem: AssetPathProblem } {
  let real: string;
  try {
    real = realpathSync(path);
  } catch (error) {
    return {
      ok: false,
      problem: { code: "unreadable-source", message: label + " does not name a readable file: " + (error instanceof Error ? error.message : String(error)) },
    };
  }
  try {
    if (!statSync(real).isFile()) {
      return { ok: false, problem: { code: "invalid-path", message: label + " names " + real + ", which is not a regular file" } };
    }
  } catch (error) {
    return { ok: false, problem: { code: "unreadable-source", message: label + " cannot be inspected at " + real + ": " + (error instanceof Error ? error.message : String(error)) } };
  }
  return { ok: true, real };
}

/**
 * Resolves one authored asset path under the profile's rule.
 *
 * Absolute values are returned unchanged: they belong to drafts only, the schema
 * already refuses them for a catalog document, and the preflight is the component
 * that reads them today (so making the resolver stat them would change behaviour
 * the ruling did not ask to change).
 */
export function resolveAssetPath(input: {
  readonly scenarioPath: string;
  readonly value: string;
  readonly profile: AssetProfile;
}): AssetResolution {
  const { value, profile } = input;
  if (isAbsolute(value)) return { ok: true, asset: { absolute: value, containmentRoot: "" } };

  const problems = packageRelativePathProblems(value);
  if (problems.length > 0) return { ok: false, problems: problems.map((message) => ({ code: "invalid-path" as const, message })) };

  if (profile === "catalog" && !value.startsWith(CATALOG_DIRECTORY + "/")) {
    return refuse("invalid-path", "a candidate or catalog document may only reference " + CATALOG_DIRECTORY + " assets; " + value + " is outside that namespace");
  }

  const packageRoot = packageRootOf(input.scenarioPath);
  if (packageRoot === null) {
    return refuse("invalid-path", "the scenario " + input.scenarioPath + " has no derivable package root, so \"" + value + "\" cannot be resolved against one");
  }

  const lexical = resolve(join(packageRoot, value.split("/").join(sep)));
  const rootLexical = profile === "catalog" ? join(packageRoot, CATALOG_DIRECTORY.split("/").join(sep)) : packageRoot;

  const root = realRegularFileDirectory(rootLexical);
  if (!root.ok) return { ok: false, problems: [root.problem] };
  const file = realRegularFile(lexical, "the referenced asset");
  if (!file.ok) return { ok: false, problems: [file.problem] };

  if (!contained(root.real, file.real)) {
    return refuse(
      "invalid-path",
      "the referenced asset " + value + " resolves to " + file.real + ", which escapes " + root.real + " (a symlink or a lexical path may not leave the containment root)",
    );
  }
  return { ok: true, asset: { absolute: file.real, containmentRoot: root.real } };
}

/** The containment root must be a real directory; a missing catalog is a repository defect, not a scenario one. */
function realRegularFileDirectory(path: string): { readonly ok: true; readonly real: string } | { readonly ok: false; readonly problem: AssetPathProblem } {
  try {
    const real = realpathSync(path);
    if (!statSync(real).isDirectory()) {
      return { ok: false, problem: { code: "invalid-path", message: "the containment root " + path + " is not a directory" } };
    }
    return { ok: true, real };
  } catch (error) {
    return { ok: false, problem: { code: "unreadable-source", message: "the containment root " + path + " cannot be read: " + (error instanceof Error ? error.message : String(error)) } };
  }
}

/** One issue per problem, addressed to the authored pointer (e.g. "/target/path"). */
export function assetIssues(result: Extract<AssetResolution, { ok: false }>, pointer: string): readonly ValidationIssue[] {
  return result.problems.map((problem) => validationIssue(problem.code, problem.message, pointer));
}
