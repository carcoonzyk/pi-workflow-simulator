import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadVendorManifest } from "../../src/vendor/manifest.ts";
import { vendorRepoRoot } from "./root.ts";
import { newFixture } from "./fixture.ts";
import {
  availableUpstream,
  CAPABILITY_BUILTINS,
  HEADER_BUILTINS,
  headerSpecifiers,
  parseTransformedRegion,
  upstreamProvenanceProblems,
} from "./provenance.ts";

/**
 * Bite proofs for the capability dimension of the declared import header
 * (review B1, pi-workflow-simulator#17).
 *
 * The header is the only authored region of a vendored file, so the set of
 * specifiers it may name is the whole capability surface of that region. Node
 * resolving a specifier is not permission: `node:child_process`, `node:http`,
 * `node:net` and `node:module` all resolve, and the pre-B1 rule waved every
 * builtin through, which left the one capability the repository forbids
 * everywhere else reachable from the one region no other guard scans.
 *
 * Every case here rewrites the header of a copied vendored file and re-records
 * its digest (`./fixture.ts`), so the header rule is the only detector left.
 */
const ROOT = vendorRepoRoot();
const UPSTREAM = availableUpstream(ROOT);
const AGENT_NAMES = "src/vendor/pi-subagents/agent-names.ts";
const EDIT_DISTANCE = "src/vendor/pi-subagents/shared/edit-distance.ts";
const ENTRIES = ["agent-names", "edit-distance"];
const FILES = [AGENT_NAMES, EDIT_DISTANCE];
const COMMITTED_IMPORT = 'import { closestMatch } from "./shared/edit-distance.ts";';

/** Problems for a copy of agent-names.ts whose single header import names `specifier`. */
function headerWith(specifier: string): string[] {
  const source = readFileSync(join(ROOT, AGENT_NAMES), "utf8");
  assert.equal(source.split("\n")[0], COMMITTED_IMPORT, "the fixture must rewrite the real header line");
  const bytes = source.replace(COMMITTED_IMPORT, `import { closestMatch } from ${JSON.stringify(specifier)};`);
  assert.notEqual(bytes, source, "the header rewrite must apply or the proof is void");
  const fixture = newFixture(ROOT, ENTRIES, FILES);
  try {
    fixture.write(AGENT_NAMES, bytes);
    return upstreamProvenanceProblems({ root: fixture.root, upstreamRoot: UPSTREAM });
  } finally {
    fixture.dispose();
  }
}

test("a declared header may not reach a host capability, even though Node resolves it", () => {
  const problems = headerWith("node:child_process");
  assert.equal(problems.length, 1, problems.join("\n"));
  assert.match(problems[0] ?? "", /header line 1/u);
  assert.match(problems[0] ?? "", /node:child_process/u);
  assert.match(problems[0] ?? "", /host capability/u);
});

test("every spelling of a capability builtin is refused, prefixed or bare", () => {
  // Data-driven census over the capability surface: the prefixed form, the bare
  // form Node also resolves, and the whole family the repository bans in authored
  // code (test/guards/dispatch-scanner.ts). Each entry names the branch it must
  // reach, so removing either branch turns exactly one case red.
  const spellings: readonly { readonly specifier: string; readonly kind: "capability" | "bare" }[] = [
    { specifier: "node:child_process", kind: "capability" },
    { specifier: "child_process", kind: "bare" },
    { specifier: "node:http", kind: "capability" },
    { specifier: "http", kind: "bare" },
    { specifier: "node:https", kind: "capability" },
    { specifier: "node:net", kind: "capability" },
    { specifier: "node:tls", kind: "capability" },
    { specifier: "node:dgram", kind: "capability" },
    { specifier: "node:worker_threads", kind: "capability" },
    { specifier: "node:module", kind: "capability" },
    { specifier: "module", kind: "bare" },
    { specifier: "node:vm", kind: "capability" },
  ];
  for (const { specifier, kind } of spellings) {
    const message = kind === "capability" ? /host capability/u : /bare builtin/u;
    if (kind === "capability") {
      // The prefixed cases must be a recorded capability, not an accidental miss.
      assert.ok(CAPABILITY_BUILTINS.includes(specifier), `${specifier} must be a declared capability builtin`);
    }
    const problems = headerWith(specifier);
    assert.equal(problems.length, 1, `header import of ${specifier} must be one problem: ${problems.join("\n")}`);
    assert.match(problems[0] ?? "", message, `the problem must name the reason for ${specifier}`);
  }
});

test("the builtin whitelist is closed: a benign builtin that is not listed is refused", () => {
  // "Not dangerous" is not the bar. A header may reach a builtin only when the
  // repository listed it, because that list is what a reviewer can audit.
  for (const specifier of ["node:os", "node:url", "node:util"]) {
    const problems = headerWith(specifier);
    assert.ok(problems.length >= 1, `header import of ${specifier} must be a problem, saw none`);
    assert.match(problems[0] ?? "", /closed builtin whitelist/u);
  }
});

test("the builtin whitelist is exactly the builtin surface the committed headers use", () => {
  // Both directions over the whole manifest, no filter and no early exit: an entry
  // added to HEADER_BUILTINS that no header uses would be a dormant permission a
  // reviewer cannot see, and a header that starts using an unlisted builtin would
  // be a silent widening. Either one shows up as a diff here.
  const used = loadVendorManifest(ROOT).flatMap((entry) => {
    const rule = parseTransformedRegion(entry.transformedRegion);
    if (rule.kind !== "extract" || rule.headerLines === 0) return [];
    return headerSpecifiers(rule, readFileSync(join(ROOT, entry.vendoredPath), "utf8")).filter((specifier) =>
      specifier.startsWith("node:"),
    );
  });
  assert.deepEqual([...new Set(used)].sort(), [...HEADER_BUILTINS].sort());
});

test("the whitelisted builtin and the locked dependency still pass", () => {
  // Positive control: a rule that simply refused every builtin would break the
  // committed header of host-command.ts, which imports node:path.
  assert.deepEqual(headerWith("node:path"), [], "node:path is declared in the committed header set");
  assert.deepEqual(headerWith("acorn"), [], "acorn is the locked runtime dependency");
});
