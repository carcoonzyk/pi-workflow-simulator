import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { canonicalAgentAliases } from "../../src/agents/frontmatter.ts";
import {
  ALIAS_ADAPTER,
  AliasAdapterBaselineError,
  aliasAdapterProblems,
  loadUpstreamAliasOracle,
  resolveAliasUpstreamRoot,
} from "./upstream-alias-oracle.ts";
import { BASELINE_COMMIT, UPSTREAM_ENV } from "../vendor/provenance.ts";

/**
 * Negative control for the alias differential (pi-workflow-simulator#16).
 *
 * The differential in `alias-diff.test.ts` is only worth what its failure branch
 * is worth. If a missing checkout, a moved commit, drifted bytes or a reshaped
 * declaration degraded into a skip, the suite would print green while nothing was
 * compared against upstream — the exact false assurance the ticket forbids.
 *
 * These fixtures build fake checkouts under /mnt/tmp and aim the production entry
 * point (`loadUpstreamAliasOracle`) at them, so each failure branch is executed
 * rather than described. They never need the real checkout, so they also run in
 * an environment where upstream is absent.
 */
const TMP_BASE = "/mnt/tmp";

const UPSTREAM_BYTES = (() => {
  try {
    return readFileSync(join(resolveAliasUpstreamRoot(), ALIAS_ADAPTER.upstreamPath), "utf8");
  } catch {
    return undefined;
  }
})();

interface CheckoutFixture {
  readonly root: string;
  dispose(): void;
}

/** A fake checkout: `.git` HEAD for the commit and the upstream file (optional). */
function makeCheckout(options: { readonly commit?: string; readonly agents?: string | null }): CheckoutFixture {
  const root = mkdtempSync(join(TMP_BASE, "pi-workflow-simulator-alias-baseline-"));
  try {
    mkdirSync(join(root, ".git", "refs", "heads"), { recursive: true });
    writeFileSync(join(root, ".git", "HEAD"), "ref: refs/heads/main\n");
    writeFileSync(join(root, ".git", "refs", "heads", "main"), `${options.commit ?? BASELINE_COMMIT}\n`);
    if (options.agents !== null) {
      const path = join(root, ALIAS_ADAPTER.upstreamPath);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, options.agents ?? UPSTREAM_BYTES ?? "");
    }
  } catch (error) {
    rmSync(root, { recursive: true, force: true });
    throw error;
  }
  return { root, dispose: () => rmSync(root, { recursive: true, force: true }) };
}

/** Fails the load and returns the named problems, so each branch is seen, not inferred. */
async function problemsOf(root: string): Promise<readonly string[]> {
  try {
    await loadUpstreamAliasOracle({ upstreamRoot: root });
  } catch (thrown) {
    assert.ok(thrown instanceof AliasAdapterBaselineError, "the differential must refuse to run, not resolve");
    return thrown.problems;
  }
  assert.fail("the differential resolved against an unverifiable baseline");
}

test("the pinned baseline is pi-subagents v0.82.0 at d85cc77 with the recorded agents.ts digest", () => {
  // The constants are the fact source of every other assertion here, so they are
  // pinned themselves: retargeting the differential silently is impossible.
  assert.equal(ALIAS_ADAPTER.project, "pi-subagents");
  assert.equal(ALIAS_ADAPTER.version, "v0.82.0");
  assert.equal(ALIAS_ADAPTER.license, "MIT");
  assert.equal(ALIAS_ADAPTER.commit, BASELINE_COMMIT);
  assert.equal(ALIAS_ADAPTER.upstreamPath, "src/agents/agents.ts");
  assert.equal(ALIAS_ADAPTER.upstreamSha256, "98455d46a56551fad67982c6e02957321f05416bea211594347900aafef9090e");
  assert.equal(ALIAS_ADAPTER.from, 725);
  assert.equal(ALIAS_ADAPTER.to, 729);
  assert.match(ALIAS_ADAPTER.declaration, /^function normalizeAgentAliases\(/u);
});

test("an absent checkout fails the differential and names the path it looked for", async () => {
  const fixture = makeCheckout({ agents: null });
  try {
    const problems = await problemsOf(fixture.root);
    assert.equal(problems.length, 1, problems.join("; "));
    assert.match(problems[0] ?? "", /src\/agents\/agents\.ts: upstream file is missing from the checkout/u);
    assert.match(problems[0] ?? "", new RegExp(UPSTREAM_ENV, "u"), "the failure must say how to point the gate at a checkout");
  } finally {
    fixture.dispose();
  }
});

test("a checkout at the wrong commit fails the differential", async () => {
  const fixture = makeCheckout({ commit: "0".repeat(40) });
  try {
    const problems = await problemsOf(fixture.root);
    assert.ok(
      problems.some((problem) => problem.includes("must be at the recorded baseline commit") && problem.includes(BASELINE_COMMIT)),
      problems.join("; "),
    );
  } finally {
    fixture.dispose();
  }
});

test("upstream bytes that drifted from the recorded digest fail the differential", async () => {
  assert.ok(
    UPSTREAM_BYTES !== undefined,
    "no read-only checkout, so this control has no pinned bytes to drift from: it fails instead of passing unmeasured",
  );
  const drifted = UPSTREAM_BYTES.replace("aliases.length > 0 ? aliases : undefined", "aliases.length >= 0 ? aliases : undefined");
  assert.notEqual(drifted, UPSTREAM_BYTES, "the mutation target must exist in the pinned declaration");
  const fixture = makeCheckout({ agents: drifted });
  try {
    const problems = await problemsOf(fixture.root);
    assert.ok(
      problems.some((problem) => problem.includes("do not match the recorded upstreamSha256")),
      problems.join("; "),
    );
  } finally {
    fixture.dispose();
  }
});

test("a reshaped declaration at 725-729 fails the differential", async () => {
  assert.ok(
    UPSTREAM_BYTES !== undefined,
    "no read-only checkout, so this control has no pinned declaration to reshape: it fails instead of passing unmeasured",
  );
  const reshaped = UPSTREAM_BYTES.replace(
    "function normalizeAgentAliases(rawAliases: string[] | undefined, agentName: string)",
    "function normalizeAgentAliases(rawAliases: string[] | undefined, agentName: string, options?: unknown)",
  );
  assert.notEqual(reshaped, UPSTREAM_BYTES, "the declaration line must be present to be reshaped");
  const fixture = makeCheckout({ agents: reshaped });
  try {
    const problems = await problemsOf(fixture.root);
    assert.ok(
      problems.some((problem) => problem.includes("no longer declare the adapter")),
      `expected the shape problem, saw: ${problems.join("; ")}`,
    );
  } finally {
    fixture.dispose();
  }
});

test("the pinned lines are verified before any value is compared, so no run can be half-checked", async () => {
  const fixture = makeCheckout({ agents: null });
  try {
    assert.ok(aliasAdapterProblems(fixture.root).length > 0);
    await assert.rejects(loadUpstreamAliasOracle({ upstreamRoot: fixture.root }), AliasAdapterBaselineError);
  } finally {
    fixture.dispose();
  }
});

test("behaviour that does not need upstream still runs in an environment without it", () => {
  // The other lanes' guarantee: the adapter itself stays testable offline. This
  // test never touches the oracle, so it passes on a machine with no checkout.
  assert.deepEqual(canonicalAgentAliases([" advisor ", "", "advisor", "oracle"], "oracle"), ["advisor"]);
  assert.equal(canonicalAgentAliases(undefined, "oracle"), undefined);
});
