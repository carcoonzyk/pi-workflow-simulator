import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseVendorManifestEntry, sha256Bytes } from "../../src/vendor/manifest.ts";
import {
  findBlockingAgentDiagnostic,
  formatAvailableAgentLines,
  normalizeAgentAliases,
  resolveAgentName,
  suggestAgentName,
} from "../../src/vendor/pi-subagents/agent-names.ts";

/**
 * Provenance guard for the vendored agent-name resolver.
 *
 * The vendored file is assembled from upstream line ranges and its digest is
 * already pinned by the repository-wide manifest gate (test/guards/
 * vendor-manifest.test.ts). This test answers the question that gate cannot:
 * *which* upstream lines are inside it, and are those lines still byte-identical?
 *
 * It runs in two layers so it can never be a silent skip:
 *
 * 1. offline: every `#region upstream:<file>:<start>-<end>` block must hash to the
 *    frozen digest recorded below — the map is the review artifact that changes
 *    only when someone re-vendors against a new upstream commit;
 * 2. live: when the read-only upstream checkout exists, each block is compared to
 *    the actual upstream lines and the manifest's upstreamSha256 is recomputed.
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const VENDORED = join(ROOT, "src", "vendor", "pi-subagents", "agent-names.ts");
const MANIFEST = join(ROOT, "src", "vendor", "manifest", "agent-names.json");
const UPSTREAM_ROOT =
  process.env["PI_SUBAGENTS_UPSTREAM"] ??
  "/absolute/project/Workspace/gitea/github/AI/AGENT/PI/PLUIN/参考/pi-subagents";

interface RegionGolden {
  readonly file: string;
  readonly start: number;
  readonly end: number;
  readonly sha256: string;
}

const REGION_GOLDEN: readonly RegionGolden[] = [
  { file: "src/agents/agents.ts", start: 37, end: 37, sha256: "731580169a542c5b896ef685a82ec7a4565f773eb721d86b4e56ecad3393cfb0" },
  { file: "src/agents/agents.ts", start: 272, end: 278, sha256: "2caa7a0b95fdda41474b23b7fe674ae98a6659d4aa8654eef8f67c5b20358c43" },
  { file: "src/agents/agents.ts", start: 280, end: 283, sha256: "dff076d888cb7f1dd276d0232d39608f993bf78ea78376fee824cda02b887b2f" },
  { file: "src/agents/agents.ts", start: 285, end: 300, sha256: "7599773f8ed4cf0230b23a1ec0dc4fd28310e01d5ec3d1dd14ecd783c5f4c5f3" },
  { file: "src/agents/agents.ts", start: 349, end: 362, sha256: "cdbd01c1d7be06022cca3e94b9f15622a5b7882a2efdba446084dbedb1ef8a72" },
  { file: "src/agents/agents.ts", start: 364, end: 367, sha256: "e5b2166a1f811b2661e94e79967bc1ee77503f7280bf6840fd209a7cf633e903" },
  { file: "src/agents/agents.ts", start: 725, end: 729, sha256: "f7e1c884c4c26bfca8da2989077e0131e0675f1284177a4ccf25d57cf5bdbb0d" },
  { file: "src/agents/agents.ts", start: 731, end: 739, sha256: "031580793af95655b99c43cdd7dadacaf15eacbf456061f795e9fe38da2b7cf7" },
  { file: "src/agents/agents.ts", start: 741, end: 767, sha256: "3c70804a6c732070d20709b5d50d5b30f26e997f851cac313027034d51cf4ae7" },
  { file: "src/shared/edit-distance.ts", start: 1, end: 15, sha256: "6aa871a79c12aca722fad35d367a0a3ac0c0beab18d31c6ac8d239ff6984a4fe" },
  { file: "src/shared/edit-distance.ts", start: 17, end: 24, sha256: "e80692c8bf180111a24eb4112070dfdbb9d2c99ee15867e70fe8e97b0e5251d0" },
  { file: "src/shared/edit-distance.ts", start: 26, end: 33, sha256: "351a84c15a94bf454d69ad701e4dfc7961621e70dd9144049a244e2e21598772" },
];

interface ExtractedRegion {
  readonly file: string;
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

function extractRegions(source: string): ExtractedRegion[] {
  const lines = source.split(/\r?\n/u);
  const regions: ExtractedRegion[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const match = /^\/\/ #region upstream:(.+):(\d+)-(\d+)$/u.exec(lines[index] ?? "");
    if (!match) continue;
    const file = match[1] ?? "";
    const start = Number(match[2]);
    const end = Number(match[3]);
    const body: string[] = [];
    let cursor = index + 1;
    while (cursor < lines.length && !(lines[cursor] ?? "").startsWith("// #endregion")) {
      body.push(lines[cursor] ?? "");
      cursor += 1;
    }
    regions.push({ file, start, end, text: `${body.join("\n")}\n` });
    index = cursor;
  }
  return regions;
}

test("every vendored region hashes to the frozen upstream digest", () => {
  const regions = extractRegions(readFileSync(VENDORED, "utf8"));

  assert.equal(regions.length, REGION_GOLDEN.length, "a region was added or dropped without updating the golden map");
  regions.forEach((region, index) => {
    const golden = REGION_GOLDEN[index];
    assert.deepEqual({ file: region.file, start: region.start, end: region.end }, { file: golden?.file, start: golden?.start, end: golden?.end });
    assert.equal(region.text.split("\n").length - 1, region.end - region.start + 1, `region ${region.file}:${region.start} line count`);
    assert.equal(
      createHash("sha256").update(region.text).digest("hex"),
      golden?.sha256,
      `vendored region ${region.file}:${region.start}-${region.end} drifted from upstream`,
    );
  });
});

test("the manifest names the same upstream ranges the file carries, digests included", () => {
  const entry = parseVendorManifestEntry(JSON.parse(readFileSync(MANIFEST, "utf8")), "agent-names.json");
  const regions = extractRegions(readFileSync(VENDORED, "utf8"));

  assert.equal(entry.upstreamPath, "src/agents/agents.ts");
  assert.equal(entry.vendoredPath, "src/vendor/pi-subagents/agent-names.ts");
  assert.equal(entry.vendoredSha256, sha256Bytes(readFileSync(VENDORED)));
  for (const region of regions) {
    assert.ok(
      entry.transformedRegion.includes(`${region.file.split("/").pop()} ${region.start}-${region.end}`),
      `transformedRegion must name ${region.file}:${region.start}-${region.end}`,
    );
  }
  assert.match(entry.transformedRegion, /src\/shared\/edit-distance\.ts/u);
});

test("the required upstream functions are exported and behave as the resolver expects", () => {
  assert.equal(typeof resolveAgentName, "function");
  assert.equal(typeof findBlockingAgentDiagnostic, "function");
  assert.equal(typeof suggestAgentName, "function");
  assert.equal(typeof formatAvailableAgentLines, "function");
  assert.equal(typeof normalizeAgentAliases, "function");

  const agent = { name: "oracle", localName: "oracle", description: "Oracle", aliases: ["advisor"], source: "user" as const };
  assert.equal(resolveAgentName("advisor", [agent]).agent?.name, "oracle");
  assert.equal(suggestAgentName("oracl", [agent]), "oracle");
  assert.deepEqual(normalizeAgentAliases(["advisor", "oracle", "advisor", " "], "oracle"), ["advisor"]);
});

test("the live upstream checkout, when present, still matches the vendored bytes", (t) => {
  if (!existsSync(join(UPSTREAM_ROOT, "src", "agents", "agents.ts"))) {
    // Not a skip of the provenance check: the offline golden above always runs.
    // This layer adds the direct upstream comparison on machines that have it.
    t.diagnostic(`upstream checkout not present at ${UPSTREAM_ROOT}; offline golden digests applied`);
    return;
  }
  const regions = extractRegions(readFileSync(VENDORED, "utf8"));
  for (const region of regions) {
    const upstream = readFileSync(join(UPSTREAM_ROOT, region.file), "utf8").split(/\r?\n/u).slice(region.start - 1, region.end).join("\n");
    assert.equal(region.text, `${upstream}\n`, `${region.file}:${region.start}-${region.end} is not byte-identical to upstream`);
  }
  const entry = parseVendorManifestEntry(JSON.parse(readFileSync(MANIFEST, "utf8")), "agent-names.json");
  // A1's manifest model makes `upstreamPath` optional (authored entries omit it), so
  // the live layer proves the anchor exists instead of assuming it: a `role: authored`
  // entry reaching this point must fail here, not recompute a digest of "undefined".
  const upstreamPath = entry.upstreamPath;
  if (typeof upstreamPath !== "string" || upstreamPath.length === 0) {
    assert.fail("agent-names.json must name its upstream path");
  }
  assert.equal(entry.upstreamSha256, sha256Bytes(readFileSync(join(UPSTREAM_ROOT, upstreamPath))));
});
