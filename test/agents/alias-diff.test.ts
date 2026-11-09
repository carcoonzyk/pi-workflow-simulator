import test from "node:test";
import assert from "node:assert/strict";
import { discoverAgentCatalog } from "../../src/agents/catalog.ts";
import { canonicalAgentAliases } from "../../src/agents/frontmatter.ts";
import { makeAgentFixture } from "./fixtures.ts";
import { ALIAS_ADAPTER, loadUpstreamAliasOracle } from "./upstream-alias-oracle.ts";

/**
 * Differential guard for the authored alias adapter (pi-workflow-simulator#16).
 *
 * `src/agents/frontmatter.ts:canonicalAgentAliases` is the one authored copy of an
 * upstream rule in this repository: upstream pi-subagents canonicalizes a parsed
 * alias list before name resolution (`src/agents/agents.ts:725-729` at the pinned
 * commit). Route B keeps that rule authored, and the condition of that decision is
 * that the copy is measured against the pinned upstream declaration itself.
 *
 * So the expected value below is not written here. The five upstream lines are
 * read from the read-only checkout, compiled and executed; this file only supplies
 * inputs and compares. Rewriting the expectation as a second implementation would
 * make the differential compare a copy to a copy, which is the failure mode the
 * ticket names.
 *
 * Three layers, deliberately separated so an absent checkout cannot turn the whole
 * file into a silent skip:
 *
 * 1. offline: the input table covers every clause the adapter claims;
 * 2. live: the adapter equals the executed upstream helper on that table (this is
 *    the leg that fails loudly when the baseline cannot be verified);
 * 3. offline: `catalog.ts` really routes parsed aliases through this adapter.
 */

type AliasClause =
  | "undefined-input"
  | "empty-list"
  | "trim"
  | "drop-blanks"
  | "stable-dedup"
  | "drop-own-name"
  | "empty-to-undefined"
  | "case-sensitive"
  | "agent-name-not-trimmed";

interface AliasCase {
  readonly id: string;
  /** The parsed alias list, exactly the shape `canonicalAgentAliases` receives. */
  readonly raw: readonly string[] | undefined;
  readonly agentName: string;
  readonly covers: readonly AliasClause[];
}

/** Clauses the ticket requires the differential to exercise. */
const REQUIRED_CLAUSES: readonly AliasClause[] = [
  "undefined-input",
  "empty-list",
  "trim",
  "drop-blanks",
  "stable-dedup",
  "drop-own-name",
  "empty-to-undefined",
  "case-sensitive",
  "agent-name-not-trimmed",
];

const CASES: readonly AliasCase[] = [
  { id: "undefined-aliases", raw: undefined, agentName: "oracle", covers: ["undefined-input", "empty-to-undefined"] },
  { id: "empty-list", raw: [], agentName: "oracle", covers: ["empty-list", "empty-to-undefined"] },
  { id: "whitespace-only-entries", raw: ["  ", "\t"], agentName: "oracle", covers: ["trim", "drop-blanks", "empty-to-undefined"] },
  { id: "trims-both-ends", raw: [" advocate ", "\tadvisor\t"], agentName: "oracle", covers: ["trim"] },
  { id: "keeps-internal-whitespace", raw: [" lead reviewer "], agentName: "oracle", covers: ["trim"] },
  { id: "drops-blank-entries", raw: ["advocate", "", "   ", "advisor"], agentName: "oracle", covers: ["drop-blanks"] },
  { id: "stable-dedupe", raw: ["b", "a", "b", "c", "a"], agentName: "oracle", covers: ["stable-dedup"] },
  { id: "dedupes-after-trimming", raw: [" x ", "x", "x  "], agentName: "oracle", covers: ["trim", "stable-dedup"] },
  { id: "drops-the-agents-own-name", raw: ["oracle", "advocate"], agentName: "oracle", covers: ["drop-own-name"] },
  {
    id: "own-name-only-becomes-undefined",
    raw: ["oracle", " oracle "],
    agentName: "oracle",
    covers: ["trim", "stable-dedup", "drop-own-name", "empty-to-undefined"],
  },
  { id: "keeps-different-casing", raw: ["Oracle", "ORACLE", "oracle"], agentName: "oracle", covers: ["case-sensitive", "drop-own-name"] },
  { id: "does-not-trim-the-agent-name", raw: ["oracle"], agentName: " oracle ", covers: ["agent-name-not-trimmed"] },
  { id: "does-not-trim-the-agent-name-reversed", raw: [" oracle"], agentName: "oracle", covers: ["trim", "agent-name-not-trimmed", "drop-own-name"] },
  {
    id: "realistic-frontmatter-list",
    raw: ["advisor", "oracle", "", "advisor", "Critic"],
    agentName: "oracle",
    covers: ["drop-blanks", "stable-dedup", "drop-own-name", "case-sensitive"],
  },
];

test("the differential table covers every clause the adapter claims", () => {
  const covered = new Set(CASES.flatMap((testCase) => testCase.covers));
  assert.deepEqual(
    REQUIRED_CLAUSES.filter((clause) => !covered.has(clause)),
    [],
    "an input-table case was dropped, so that clause is no longer differentiated",
  );
  const ids = CASES.map((testCase) => testCase.id);
  assert.equal(new Set(ids).size, ids.length, "case ids must stay unique: they are the failure message");

  // Anti-vacuity: a table of inputs that survive unchanged would compare two
  // identity functions and always be green. Both directions must be present.
  const results = CASES.map((testCase) => canonicalAgentAliases(testCase.raw, testCase.agentName));
  assert.ok(results.filter((result) => result === undefined).length >= 3, "the table must exercise the undefined result");
  assert.ok(
    results.filter((result, index) => result !== undefined && JSON.stringify(result) !== JSON.stringify(CASES[index]?.raw ?? [])).length >= 6,
    "the table must exercise list rewriting, not only pass-through",
  );
});

test("canonicalAgentAliases matches the executed upstream helper on every case", async () => {
  // No skip: an unverifiable baseline throws AliasAdapterBaselineError and this
  // test fails, which is the only honest outcome for a source differential.
  const oracle = await loadUpstreamAliasOracle();
  assert.equal(oracle.declarationSource.split("\n")[0], ALIAS_ADAPTER.declaration, "the loaded declaration is the pinned one");
  for (const testCase of CASES) {
    assert.deepEqual(
      canonicalAgentAliases(testCase.raw, testCase.agentName),
      oracle.normalizeAgentAliases(testCase.raw, testCase.agentName),
      `case ${testCase.id}: the authored adapter drifted from ${ALIAS_ADAPTER.upstreamPath}:${ALIAS_ADAPTER.from}-${ALIAS_ADAPTER.to}`,
    );
  }
});

test("the catalog routes parsed aliases through this adapter and no second one", () => {
  // Consumer-side proof, independent of the checkout: the parsed list below is
  // what `frontmatterList` yields, and the catalog's published aliases must equal
  // this adapter's output for it. A catalog that stopped calling the adapter (or
  // called a copy) returns the raw list here and fails on the first element.
  const fixture = makeAgentFixture();
  try {
    fixture.writeUserAgent("oracle.md", [
      ["name", "oracle"],
      ["description", "Decision consistency oracle"],
      ["aliases", "advisor, , advisor, oracle"],
    ]);
    const catalog = discoverAgentCatalog({ cwd: fixture.cwd, env: fixture.env, homeDir: fixture.homeDir });
    assert.equal(catalog.ok, true, catalog.diagnostics.map((diagnostic) => diagnostic.error).join("; "));
    const parsed = ["advisor", "advisor", "oracle"];
    assert.deepEqual(catalog.agents[0]?.aliases, canonicalAgentAliases(parsed, "oracle"));
  } finally {
    fixture.dispose();
  }
});
