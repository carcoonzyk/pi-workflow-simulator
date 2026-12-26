import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { sha256Bytes } from "../../src/vendor/manifest.ts";
import {
  BASELINE_COMMIT,
  DEFAULT_UPSTREAM,
  UPSTREAM_ENV,
  readUpstreamCommit,
} from "../vendor/provenance.ts";
import { pinnedUpstreamRoot } from "../vendor/upstream.ts";
import { vendorRepoRoot } from "../vendor/root.ts";

/**
 * The pinned upstream baseline of the authored alias adapter
 * (`src/agents/frontmatter.ts:canonicalAgentAliases`, pi-workflow-simulator#16).
 *
 * Route B (decided in pi-workflow-simulator#12 comment 8851) keeps the five-line
 * canonicalization helper in the authored frontmatter layer instead of carrying
 * it byte-for-byte, because the upstream declaration is module-private and the
 * manifest grammar has no channel for the `export { … };` line an explicit
 * re-export would need (the header accepts imports and blank lines only, the
 * type projection accepts members that exist verbatim upstream — see
 * docs/vendor-manifest.md). That decision is conditional on this file: the
 * authored copy must stay directly comparable to one fixed upstream declaration.
 *
 * Nothing here is a second implementation of the rule. The expected value of the
 * differential is produced by executing the pinned upstream lines themselves.
 */
export interface AliasAdapterBaseline {
  readonly project: string;
  readonly version: string;
  readonly license: string;
  /** The only upstream commit this adapter is verified against. */
  readonly commit: string;
  /** Upstream file, relative to the pi-subagents repository root. */
  readonly upstreamPath: string;
  /** SHA-256 of the whole untouched upstream file at `commit`. */
  readonly upstreamSha256: string;
  /** Inclusive 1-based line range of the private declaration inside `upstreamPath`. */
  readonly from: number;
  readonly to: number;
  /** The exact first line of the declaration; a moved or renamed helper is a failure. */
  readonly declaration: string;
}

export const ALIAS_ADAPTER: AliasAdapterBaseline = {
  project: "pi-subagents",
  version: "v0.82.0",
  license: "MIT",
  commit: BASELINE_COMMIT,
  upstreamPath: "src/agents/agents.ts",
  upstreamSha256: "98455d46a56551fad67982c6e02957321f05416bea211594347900aafef9090e",
  from: 725,
  to: 729,
  declaration:
    "function normalizeAgentAliases(rawAliases: string[] | undefined, agentName: string): string[] | undefined {",
};

export type NormalizeAgentAliases = (
  rawAliases: readonly string[] | undefined,
  agentName: string,
) => string[] | undefined;

export interface UpstreamAliasOracle {
  readonly normalizeAgentAliases: NormalizeAgentAliases;
  /** The five upstream lines the function was compiled from, verbatim. */
  readonly declarationSource: string;
  readonly upstreamRoot: string;
}

/** Temporary module roots; the design forbids /tmp, so everything lives under /mnt/tmp. */
const TMP_BASE = "/mnt/tmp";

/**
 * The differential cannot run, so it says so and fails. It is never a skip: a
 * green suite that quietly stopped comparing against upstream is exactly the
 * false assurance pi-workflow-simulator#16 exists to prevent.
 */
export class AliasAdapterBaselineError extends Error {
  readonly problems: readonly string[];

  constructor(problems: readonly string[]) {
    super(`alias adapter baseline is not verifiable, so the differential cannot run:\n- ${problems.join("\n- ")}`);
    this.name = "AliasAdapterBaselineError";
    this.problems = problems;
  }
}

export function resolveAliasUpstreamRoot(upstreamRoot?: string | undefined): string {
  const configured = upstreamRoot ?? process.env[UPSTREAM_ENV] ?? DEFAULT_UPSTREAM;
  // The shared checkout's HEAD is not a frozen fact: resolve to the pinned
  // baseline bytes (materialized under /mnt/tmp when HEAD has moved on).
  return pinnedUpstreamRoot(configured, vendorRepoRoot()) ?? configured;
}

function declarationSourceOf(bytes: string): string | undefined {
  const lines = bytes.split("\n");
  if (lines.length < ALIAS_ADAPTER.to) return undefined;
  return lines.slice(ALIAS_ADAPTER.from - 1, ALIAS_ADAPTER.to).join("\n");
}

/**
 * Every problem with the checkout as a baseline, as human-readable sentences.
 *
 * All checks run before any is reported as fatal, so a checkout that is both on
 * the wrong commit and missing the declaration names both instead of hiding the
 * second behind the first. Same failure idiom as `test/vendor/provenance.ts`.
 */
export function aliasAdapterProblems(upstreamRoot?: string | undefined): string[] {
  const root = resolveAliasUpstreamRoot(upstreamRoot);
  const problems: string[] = [];
  const path = join(root, ALIAS_ADAPTER.upstreamPath);
  if (!existsSync(path)) {
    problems.push(
      `${ALIAS_ADAPTER.upstreamPath}: upstream file is missing from the checkout at ${root} (set ${UPSTREAM_ENV})`,
    );
    return problems;
  }
  const bytes = readFileSync(path, "utf8");
  const commit = readUpstreamCommit(root);
  if (commit !== ALIAS_ADAPTER.commit) {
    problems.push(
      `the read-only checkout must be at the recorded baseline commit ${ALIAS_ADAPTER.commit}; it is at ${commit ?? "an unreadable HEAD"}`,
    );
  }
  const digest = sha256Bytes(bytes);
  if (digest !== ALIAS_ADAPTER.upstreamSha256) {
    problems.push(
      `${ALIAS_ADAPTER.upstreamPath}: upstream bytes do not match the recorded upstreamSha256 (recorded ${ALIAS_ADAPTER.upstreamSha256}, checkout ${digest})`,
    );
  }
  const declarationSource = declarationSourceOf(bytes);
  if (declarationSource === undefined) {
    problems.push(
      `${ALIAS_ADAPTER.upstreamPath}: the file has only ${bytes.split("\n").length} lines, so ${ALIAS_ADAPTER.from}-${ALIAS_ADAPTER.to} cannot hold the adapter`,
    );
  } else if (declarationSource.split("\n")[0] !== ALIAS_ADAPTER.declaration) {
    problems.push(
      `${ALIAS_ADAPTER.upstreamPath}: lines ${ALIAS_ADAPTER.from}-${ALIAS_ADAPTER.to} no longer declare the adapter: ${JSON.stringify(declarationSource.split("\n")[0])}`,
    );
  }
  return problems;
}

/**
 * Loads the pinned upstream declaration as a callable function.
 *
 * The five lines are written to a temporary `.mts` module (Node strips the type
 * annotations with its own loader) and imported, so the expected value comes from
 * upstream source and not from a paraphrase of it. The only authored byte added
 * to the module is the `export` line; `declarationSource` keeps the verbatim
 * snippet available for assertions.
 */
export async function loadUpstreamAliasOracle(
  options: { readonly upstreamRoot?: string | undefined } = {},
): Promise<UpstreamAliasOracle> {
  const root = resolveAliasUpstreamRoot(options.upstreamRoot);
  const problems = aliasAdapterProblems(options.upstreamRoot);
  if (problems.length > 0) throw new AliasAdapterBaselineError(problems);
  const declarationSource = declarationSourceOf(readFileSync(join(root, ALIAS_ADAPTER.upstreamPath), "utf8"));
  if (declarationSource === undefined) throw new AliasAdapterBaselineError(aliasAdapterProblems(options.upstreamRoot));
  return {
    normalizeAgentAliases: await compileDeclaration(declarationSource, `${ALIAS_ADAPTER.upstreamPath}:${ALIAS_ADAPTER.from}-${ALIAS_ADAPTER.to}`),
    declarationSource,
    upstreamRoot: root,
  };
}

async function compileDeclaration(declarationSource: string, origin: string): Promise<NormalizeAgentAliases> {
  const dir = mkdtempSync(join(TMP_BASE, "pi-workflow-simulator-alias-"));
  try {
    const file = join(dir, "normalize-agent-aliases.mts");
    writeFileSync(file, `${declarationSource}\nexport { normalizeAgentAliases };\n`);
    const loaded: unknown = await import(pathToFileURL(file).href);
    const candidate = typeof loaded === "object" && loaded !== null ? (loaded as Record<string, unknown>)["normalizeAgentAliases"] : undefined;
    if (typeof candidate !== "function") {
      throw new AliasAdapterBaselineError([`${origin}: the compiled declaration does not export normalizeAgentAliases`]);
    }
    return candidate as NormalizeAgentAliases;
  } catch (error) {
    if (error instanceof AliasAdapterBaselineError) throw error;
    throw new AliasAdapterBaselineError([`${origin}: the pinned lines no longer compile as normalizeAgentAliases: ${message(error)}`]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
