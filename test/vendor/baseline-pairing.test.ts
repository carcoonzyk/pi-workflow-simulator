import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadVendorManifest, sha256Bytes, VENDOR_SOURCE_IDENTITY } from "../../src/vendor/manifest.ts";
import { vendorRepoRoot } from "./root.ts";
import { newFixture } from "./fixture.ts";
import { AGENT_NAME_RANGES, EDIT_DISTANCE_RANGES } from "./range-goldens.ts";
import { availableUpstream, BASELINE_COMMIT, parseTransformedRegion, upstreamProvenanceProblems } from "./provenance.ts";
import { ALIAS_ADAPTER } from "../agents/upstream-alias-oracle.ts";

/**
 * Regression guard for pi-workflow-simulator#106: the vendored baseline commit
 * and the projection expectations derived from it are one paired record.
 *
 * The 16 vendor reds were not a projection defect: the vendored snapshot still
 * reproduces pi-subagents v0.82.0 / d85cc770 byte for byte, while the shared
 * read-only checkout had advanced to v0.90.0 (198 commits later). A one-sided
 * edit - bumping the commit without re-deriving expectations, or editing a
 * projection/range/alias expectation without moving the commit - must stay red
 * on its own pairing line instead of silently riding a changed checkout.
 */
const ROOT = vendorRepoRoot();

interface BaselinePairing {
  readonly commit: string;
  readonly version: string;
  readonly upstreamDigests: readonly string[];
  readonly projections: readonly string[];
  readonly ranges: readonly string[];
  readonly alias: readonly string[];
}

function fingerprint(lines: readonly string[]): string {
  return createHash("sha256").update(`${[...lines].sort().join("\n")}\n`).digest("hex");
}

function currentPairing(): BaselinePairing {
  const entries = loadVendorManifest(ROOT);
  const upstreamDigests: string[] = [];
  const projections: string[] = [];
  for (const entry of entries) {
    if (entry.upstreamPath !== undefined && entry.upstreamSha256 !== undefined) {
      upstreamDigests.push(`${entry.upstreamPath}=${entry.upstreamSha256}`);
    }
    const rule = parseTransformedRegion(entry.transformedRegion);
    if (rule.kind !== "extract") continue;
    for (const projection of rule.projections) {
      projections.push(
        `${entry.vendoredPath}#${projection.name}@${projection.from}-${projection.to} keep=${projection.members.join(",")}`,
      );
    }
  }
  return {
    commit: BASELINE_COMMIT,
    version: VENDOR_SOURCE_IDENTITY.version,
    upstreamDigests,
    projections,
    ranges: [
      ...AGENT_NAME_RANGES.map((range) => `src/agents/agents.ts:${range.from}-${range.to}:${range.sha256}`),
      ...EDIT_DISTANCE_RANGES.map((range) => `src/shared/edit-distance.ts:${range.from}-${range.to}:${range.sha256}`),
    ],
    alias: [
      `${ALIAS_ADAPTER.commit}|${ALIAS_ADAPTER.upstreamPath}|${ALIAS_ADAPTER.upstreamSha256}|${ALIAS_ADAPTER.from}-${ALIAS_ADAPTER.to}|${ALIAS_ADAPTER.declaration}`,
    ],
  };
}

/**
 * Frozen pairing anchor. Both halves of the baseline record live here: the
 * commit/version, and the digests of every expectation derived from its bytes.
 * Updating one side alone changes exactly one pairing problem.
 */
const PAIRING_ANCHOR = {
  commit: "d85cc77024c745df19a84ed5b676ae2327331091",
  version: "0.82.0",
  upstreamDigests: "c1442b515d6ff408b3e9aa451517392bb25d8061a53a9d8892e58ad9082ac8aa",
  projections: "0d9552f3d90f0d17dc3a46f1a27b90f719b542ed9e2e3a7e15c3aa0a5bde08ae",
  ranges: "1c8b62a07bdbe341f0037f2c1b21df7717a6a27b9e0cb69f577e8c7aef36918d",
  alias: "b3936e130b25d4c31c9c1b4d45bff27f3fd69b810f56a9732d015f0667655015",
} as const;

interface PairingAnchor {
  readonly commit: string;
  readonly version: string;
  readonly upstreamDigests: string;
  readonly projections: string;
  readonly ranges: string;
  readonly alias: string;
}

function anchorOf(pairing: BaselinePairing): PairingAnchor {
  return {
    commit: pairing.commit,
    version: pairing.version,
    upstreamDigests: fingerprint(pairing.upstreamDigests),
    projections: fingerprint(pairing.projections),
    ranges: fingerprint(pairing.ranges),
    alias: fingerprint(pairing.alias),
  };
}

function pairingProblems(pairing: BaselinePairing, anchor: PairingAnchor): string[] {
  const problems: string[] = [];
  if (pairing.commit !== anchor.commit) {
    problems.push(`the vendor commit ${pairing.commit} is not the paired anchor commit ${anchor.commit}`);
  }
  if (pairing.version !== anchor.version) {
    problems.push(`the vendor version ${pairing.version} is not the paired anchor version ${anchor.version}`);
  }
  if (fingerprint(pairing.upstreamDigests) !== anchor.upstreamDigests) {
    problems.push("the recorded upstream digests drifted from the paired baseline anchor");
  }
  if (fingerprint(pairing.projections) !== anchor.projections) {
    problems.push("the projection expectations drifted from the paired baseline anchor");
  }
  if (fingerprint(pairing.ranges) !== anchor.ranges) {
    problems.push("the range expectations drifted from the paired baseline anchor");
  }
  if (fingerprint(pairing.alias) !== anchor.alias) {
    problems.push("the alias adapter baseline drifted from the paired baseline anchor");
  }
  return problems;
}

test("the vendor commit and the projection expectations are one paired record", () => {
  assert.deepEqual(pairingProblems(currentPairing(), PAIRING_ANCHOR), []);
});

test("changing only the commit or only the expectations fails its own pairing line", () => {
  // Teeth control: each one-sided mutation must red exactly one pairing problem,
  // so no single blanket assertion can mask which half of the pair moved. The
  // anchor is derived from the current pairing so this proof stays independent of
  // the frozen anchor above.
  const pairing = currentPairing();
  const anchor = anchorOf(pairing);
  assert.deepEqual(pairingProblems(pairing, anchor), []);
  const cases: readonly {
    readonly name: string;
    readonly mutate: (candidate: BaselinePairing) => BaselinePairing;
    readonly expected: RegExp;
  }[] = [
    {
      name: "commit-only",
      mutate: (candidate) => ({ ...candidate, commit: "c874aa074ba1b4a591ac4f59c906ea83102c9d47" }),
      expected: /vendor commit/u,
    },
    {
      name: "upstream-digest-only",
      mutate: (candidate) => ({
        ...candidate,
        upstreamDigests: [...candidate.upstreamDigests, `src/agents/agents.ts=${"0".repeat(64)}`],
      }),
      expected: /upstream digests/u,
    },
    {
      name: "projection-only",
      mutate: (candidate) => ({
        ...candidate,
        projections: [...candidate.projections, "src/vendor/pi-subagents/agent-names.ts#Injected@1-1 keep=x"],
      }),
      expected: /projection expectations/u,
    },
    {
      name: "range-only",
      mutate: (candidate) => ({
        ...candidate,
        ranges: [...candidate.ranges, `src/agents/agents.ts:1-1:${"0".repeat(64)}`],
      }),
      expected: /range expectations/u,
    },
    {
      name: "alias-only",
      mutate: (candidate) => ({ ...candidate, alias: [...candidate.alias, "drifted"] }),
      expected: /alias adapter baseline/u,
    },
  ];
  for (const mutation of cases) {
    const problems = pairingProblems(mutation.mutate(pairing), anchor);
    assert.equal(problems.length, 1, `${mutation.name}: ${problems.join("; ")}`);
    assert.match(problems[0] ?? "", mutation.expected, mutation.name);
  }
});

test("the pinned baseline commit's bytes reproduce every recorded expectation", () => {
  const upstreamRoot = availableUpstream(ROOT);
  assert.ok(
    upstreamRoot !== undefined,
    "the read-only checkout must expose the pinned baseline commit (it may be an ancestor of HEAD)",
  );
  assert.deepEqual(
    upstreamProvenanceProblems({ root: ROOT, upstreamRoot }),
    [],
    "the pinned baseline bytes must reproduce the vendored bytes and projections",
  );
  const agents = readFileSync(join(upstreamRoot, "src/agents/agents.ts"), "utf8").split(/\r?\n/u);
  for (const range of AGENT_NAME_RANGES) {
    const slice = `${agents.slice(range.from - 1, range.to).join("\n")}\n`;
    assert.equal(sha256Bytes(slice), range.sha256, `agents.ts:${range.from}-${range.to} does not match the pinned bytes`);
  }
  const editDistance = readFileSync(join(upstreamRoot, "src/shared/edit-distance.ts"), "utf8").split(/\r?\n/u);
  for (const range of EDIT_DISTANCE_RANGES) {
    const slice = `${editDistance.slice(range.from - 1, range.to).join("\n")}\n`;
    assert.equal(
      sha256Bytes(slice),
      range.sha256,
      `edit-distance.ts:${range.from}-${range.to} does not match the pinned bytes`,
    );
  }
});

test("the default provenance entry resolves the pinned baseline instead of passing on manifest anchors", () => {
  // Absence proof for the default `availableUpstream(root)` call inside
  // `upstreamProvenanceProblems`: the fixture's vendored digest is re-recorded,
  // so only the pinned upstream bytes can detect the tampered body.
  const vendoredPath = "src/vendor/pi-subagents/shared/edit-distance.ts";
  const fixture = newFixture(ROOT, ["edit-distance"], [vendoredPath]);
  try {
    const source = readFileSync(join(ROOT, vendoredPath), "utf8");
    const tampered = source.replace("export function closestMatch", "export function closestMatch ");
    assert.notEqual(tampered, source, "the mutation target must exist in the vendored file");
    fixture.write(vendoredPath, tampered);
    const problems = upstreamProvenanceProblems({ root: fixture.root });
    assert.ok(
      problems.some((problem) => problem.includes("not the declared transformation")),
      `the default provenance entry must verify against the pinned baseline, saw: ${problems.join("; ")}`,
    );
  } finally {
    fixture.dispose();
  }
});
