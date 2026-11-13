import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { KNIP_BIN, REPO_ROOT } from "../fixtures/export-surface/harness.ts";

/**
 * Behaviour guards for the production census *inputs* (pi-workflow-simulator#98, S4a).
 *
 * The census kernel (#91) measures whatever knip is told to look at; it cannot notice
 * that it was told to look at the wrong tree. Two input defects did exactly that
 * (#95 review, oracle 9955):
 *
 * 1. `tsconfig.json` had no `outDir`, so knip could not map the published
 *    `./dist/contracts/index.js` back to `src/contracts/index.ts`. The module that IS
 *    the `exports["./contracts"]` body was therefore reported as an unused *file* in the
 *    production profile, and every export behind it was invisible.
 * 2. knip 6.44.2's production mode only adopts `!`-suffixed entries (plus the `start`
 *    script), so `src/catalog/index.ts` - reached at runtime by the `catalog:index` /
 *    `catalog:check` scripts - silently dropped out of the production graph.
 *
 * Both guards below measure the **real** local knip against **this** repository with the
 * argv the census uses (`scripts/export-surface/census.mjs`), so they fail when the input
 * is withdrawn rather than when a fixture drifts. They are deliberately blind to
 * *counts*: the population may shrink as #95 cleans up, but these two roots may not stop
 * being measured.
 */

/** The same explicit kind set the census uses (#88 D2 - never the `--exports` shortcut). */
const INCLUDE = "exports,types,nsExports,nsTypes";

const GOVERNED_KINDS = ["exports", "types", "nsExports", "nsTypes"] as const;

interface RawEntry {
  readonly name?: string;
  readonly namespace?: string;
}

interface RawIssue {
  readonly file: string;
  readonly files?: readonly { readonly name?: string }[];
  readonly [kind: string]: unknown;
}

interface CensusRun {
  readonly status: number | null;
  readonly issues: readonly RawIssue[];
}

/** Run one profile exactly as `census.mjs` does: same binary, same flags, same root. */
function runProfile(profile: "default" | "production"): CensusRun {
  const argv = [
    "--include",
    INCLUDE,
    ...(profile === "production" ? ["--production"] : []),
    "--reporter",
    "json",
    "--no-progress",
  ];
  const result = spawnSync(KNIP_BIN, argv, {
    cwd: REPO_ROOT,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  assert.equal(
    result.error,
    undefined,
    `knip ${profile} could not be executed: ${String(result.error?.message)}`,
  );
  assert.equal(
    result.status,
    1,
    `knip ${profile} must report findings (status 1); a clean tool run here means the input moved`,
  );
  let parsed: { issues?: RawIssue[] };
  try {
    parsed = JSON.parse(result.stdout ?? "") as { issues?: RawIssue[] };
  } catch (error) {
    assert.fail(
      `knip ${profile} stdout is not JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  assert.ok(Array.isArray(parsed.issues), `knip ${profile} printed no issues array`);
  return { status: result.status, issues: parsed.issues };
}

/** Files knip reports as unused: the issue's own file name appears in its `files` list. */
function unusedFiles(issues: readonly RawIssue[]): Set<string> {
  const unused = new Set<string>();
  for (const issue of issues) {
    for (const entry of issue.files ?? []) {
      if (entry.name === issue.file) unused.add(issue.file);
    }
  }
  return unused;
}

/** Logical `kind:module#symbol` identities, the identity grammar of #88 D4. */
function identities(issues: readonly RawIssue[]): Set<string> {
  const found = new Set<string>();
  for (const issue of issues) {
    for (const kind of GOVERNED_KINDS) {
      const entries = issue[kind];
      if (!Array.isArray(entries)) continue;
      for (const entry of entries as RawEntry[]) {
        if (typeof entry.name !== "string") continue;
        const symbol =
          typeof entry.namespace === "string" ? `${entry.namespace}.${entry.name}` : entry.name;
        found.add(`${kind}:${issue.file}#${symbol}`);
      }
    }
  }
  return found;
}

test("the published ./contracts module is measured by the production profile, not skipped as an unused file", () => {
  const production = runProfile("production");
  const unused = unusedFiles(production.issues);
  assert.equal(
    unused.has("src/contracts/index.ts"),
    false,
    'src/contracts/index.ts is the body of package.json exports["./contracts"], so the production graph must reach it; ' +
      "it is reported as an unused file again, which means tsconfig.json#compilerOptions.outDir no longer maps dist/contracts/index.js back to src/",
  );
});

test("the audited runtime entry keeps its place in the production graph", () => {
  const production = runProfile("production");
  const found = identities(production.issues);
  const identity = "exports:src/catalog/index.ts#catalogIndexScript";
  assert.equal(
    found.has(identity),
    true,
    `${identity} is the runtime entry package.json scripts catalog:index/catalog:check reach through a string dynamic import; ` +
      "the production profile no longer reports it, which means knip.json's audited `!` suffix on src/catalog/index.ts was withdrawn " +
      "(knip 6.44.2 adopts only `!`-suffixed entries in production mode; `start` is the only script it adopts by itself)",
  );
  assert.equal(
    unusedFiles(production.issues).has("src/catalog/index.ts"),
    false,
    "src/catalog/index.ts is a runtime entry, so it must never be measured as an unused production file",
  );
});

test("only the entries with runtime evidence carry the production suffix", () => {
  const knip = JSON.parse(readFileSync(join(REPO_ROOT, "knip.json"), "utf8")) as {
    entry: readonly string[];
  };
  const productionEntries = knip.entry
    .filter((pattern) => pattern.endsWith("!"))
    .map((pattern) => pattern.slice(0, -1))
    .sort();
  assert.deepEqual(
    productionEntries,
    ["src/catalog/index.ts"],
    "the `!` set is the reviewed runtime-root set: src/catalog/index.ts is reached by package.json#scripts.catalog:index/catalog:check, " +
      "while src/index.ts and src/contracts/index.ts are reached through package.json exports (source-mapped via outDir) and " +
      "src/drafts/index.ts / src/report/v2/index.ts have no independent runtime evidence. " +
      "Adding a `!` (or a glob) without that evidence turns runtime debt into a silent exemption",
  );
});
