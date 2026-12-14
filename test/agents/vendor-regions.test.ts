import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadVendorManifest, sha256Bytes, type VendorManifestEntry } from "../../src/vendor/manifest.ts";
import {
  findBlockingAgentDiagnostic,
  formatAvailableAgentLines,
  resolveAgentName,
  suggestAgentName,
} from "../../src/vendor/pi-subagents/agent-names.ts";
import {
  availableUpstream,
  declaredHeader,
  expectedVendoredBytes,
  parseTransformedRegion,
  type TransformedRegion,
} from "../vendor/provenance.ts";
import { EXTRACTIONS, type Extraction } from "../vendor/range-goldens.ts";

/**
 * Provenance guard for the vendored agent-name resolver.
 *
 * The manifest gate (test/vendor/provenance.ts) proves the *whole* vendored file
 * is the declared transformation of upstream. This test answers the question that
 * gate cannot: *which* upstream lines are carried, and do those lines still hash
 * to the frozen digests below?
 *
 * It consumes the manifest's `transformedRegion` through the same parser the gate
 * uses (review R2/P2-1): a rule that the gate cannot apply is a failure here too,
 * so this file can never pin a prose description by substring. It runs in two
 * layers so it can never be a silent skip:
 *
 * 1. offline: the declared ranges are exactly the reviewed set, and each range —
 *    recovered from the vendored file at the offsets the rule declares — hashes to
 *    its frozen digest. The map is the review artifact that changes only when
 *    someone re-vendors against a new upstream commit;
 * 2. live: when the read-only upstream checkout exists, the whole file is rebuilt
 *    from those slices and compared byte for byte, and each range is compared to
 *    the actual upstream lines.
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
// Pinned baseline bytes, resolved from the shared checkout's baseline commit
// rather than its mutable HEAD (pi-workflow-simulator#106).
const UPSTREAM_ROOT = availableUpstream(ROOT);
const PROJECTION_MARKER = "// --- type projection: ";

function entryOf(vendoredPath: string): VendorManifestEntry {
  const entry = loadVendorManifest(ROOT).find((candidate) => candidate.vendoredPath === vendoredPath);
  assert.ok(entry, `${vendoredPath} must have a manifest entry`);
  return entry;
}

function ruleOf(extraction: Extraction): TransformedRegion {
  const entry = entryOf(extraction.vendoredPath);
  return parseTransformedRegion(entry.transformedRegion);
}

function sliceOf(source: string, from: number, to: number): string {
  return `${source.split(/\r?\n/u).slice(from - 1, to).join("\n")}\n`;
}

/**
 * Splits the vendored file into the declared slices using only the rule: the
 * header is the first N lines, the projection starts at its marker, and every
 * slice is exactly its upstream line count. A range added, dropped, resized or
 * reordered therefore breaks the split instead of silently passing.
 */
function declaredSlices(extraction: Extraction, vendored: string): string[] {
  const lines = vendored.split("\n");
  const body = lines.slice(extraction.headerLines);
  const marker = body.findIndex((line) => line.startsWith(PROJECTION_MARKER));
  const bodyLines = marker < 0 ? body : body.slice(0, marker);
  // Every slice is terminated by "\n": without a projection the last element is
  // that newline; with one it is consumed by the marker line's own line break.
  const trimmed = bodyLines[bodyLines.length - 1] === "" ? bodyLines.slice(0, -1) : bodyLines;
  const declared = extraction.ranges.reduce((total, range) => total + (range.to - range.from + 1), 0);
  assert.equal(trimmed.length, declared, `${extraction.vendoredPath}: the body must be exactly the declared line count`);
  assert.equal(vendored.endsWith("\n"), true, `${extraction.vendoredPath}: the body must end with a newline`);
  const slices: string[] = [];
  let offset = 0;
  for (const range of extraction.ranges) {
    const count = range.to - range.from + 1;
    slices.push(`${trimmed.slice(offset, offset + count).join("\n")}\n`);
    offset += count;
  }
  return slices;
}

test("every vendored entry declares the canonical grammar and exactly the reviewed ranges", () => {
  for (const extraction of EXTRACTIONS) {
    const entry = entryOf(extraction.vendoredPath);
    assert.equal(entry.role, "vendored");
    assert.equal(entry.upstreamPath, extraction.upstreamPath);
    const rule = parseTransformedRegion(entry.transformedRegion);
    assert.equal(rule.kind, "extract", `${extraction.vendoredPath}: ${entry.transformedRegion}`);
    if (rule.kind !== "extract") return;
    assert.equal(rule.headerLines, extraction.headerLines);
    assert.deepEqual(
      rule.ranges,
      extraction.ranges.map((range) => [range.from, range.to]),
      `${extraction.vendoredPath}: a carried range was added, dropped, resized or reordered`,
    );
    assert.equal(entry.vendoredSha256, sha256Bytes(readFileSync(join(ROOT, entry.vendoredPath))));
  }
});

test("the narrowed interfaces are the declared projection of the upstream AgentConfig range", () => {
  const agentNames = ruleOf(EXTRACTIONS[0] as Extraction);
  const editDistance = ruleOf(EXTRACTIONS[1] as Extraction);
  assert.equal(agentNames.kind, "extract");
  assert.equal(editDistance.kind, "extract");
  if (agentNames.kind !== "extract" || editDistance.kind !== "extract") return;
  assert.deepEqual(
    agentNames.projections.map((projection) => [projection.name, projection.from, projection.to]),
    [
      ["AgentConfig", 137, 201],
      ["ChainDiscoveryDiagnostic", 259, 263],
      ["AgentDiscoveryDiagnostic", 265, 270],
    ],
    "a projection is one upstream declaration span, not a cross-declaration range",
  );
  assert.deepEqual(editDistance.projections, [], "the edit-distance entry carries no authored projection");
});

test("every declared range still hashes to its frozen upstream digest", () => {
  for (const extraction of EXTRACTIONS) {
    const slices = declaredSlices(extraction, readFileSync(join(ROOT, extraction.vendoredPath), "utf8"));
    extraction.ranges.forEach((range, index) => {
      assert.equal(
        createHash("sha256").update(slices[index] ?? "").digest("hex"),
        range.sha256,
        `vendored range ${extraction.upstreamPath}:${range.from}-${range.to} drifted from upstream`,
      );
    });
  }
});

test("the live upstream checkout, when present, still reproduces the vendored bytes", (t) => {
  const upstreamRoot = UPSTREAM_ROOT;
  if (upstreamRoot === undefined || !existsSync(join(upstreamRoot, "src", "agents", "agents.ts"))) {
    // Not a skip of the offline layer above: the frozen digests always run.
    t.diagnostic("upstream baseline bytes not available; offline digests applied");
    return;
  }
  for (const extraction of EXTRACTIONS) {
    const entry = entryOf(extraction.vendoredPath);
    const upstream: string = readFileSync(join(upstreamRoot, extraction.upstreamPath), "utf8");
    assert.equal(entry.upstreamSha256, sha256Bytes(upstream), `${extraction.upstreamPath}: upstream baseline changed`);
    const vendored = readFileSync(join(ROOT, extraction.vendoredPath), "utf8");
    const rule = ruleOf(extraction);
    // Only the declared import header comes from the committed file; the type
    // projection is rebuilt from upstream (pi-workflow-simulator#17).
    assert.equal(
      expectedVendoredBytes(upstream, rule, declaredHeader(rule, vendored)),
      vendored,
      `${extraction.vendoredPath} is not the declared transformation of ${extraction.upstreamPath}`,
    );
    for (const range of extraction.ranges) {
      assert.equal(
        createHash("sha256").update(sliceOf(upstream, range.from, range.to)).digest("hex"),
        range.sha256,
        `${extraction.upstreamPath}:${range.from}-${range.to} moved in the checkout`,
      );
    }
  }
});

test("the vendored resolver still exports the resolution surface the catalog imports", () => {
  assert.equal(typeof resolveAgentName, "function");
  assert.equal(typeof findBlockingAgentDiagnostic, "function");
  assert.equal(typeof suggestAgentName, "function");
  assert.equal(typeof formatAvailableAgentLines, "function");

  const agent = { name: "oracle", localName: "oracle", description: "Oracle", aliases: ["advisor"], source: "user" as const };
  assert.equal(resolveAgentName("advisor", [agent]).agent?.name, "oracle");
  assert.equal(suggestAgentName("oracl", [agent]), "oracle");
  assert.deepEqual(formatAvailableAgentLines([agent]), ["- oracle (user) — Oracle"]);
  assert.equal(findBlockingAgentDiagnostic("oracle", [agent], []), undefined);
});
