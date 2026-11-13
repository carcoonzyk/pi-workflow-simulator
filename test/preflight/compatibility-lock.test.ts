import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { COMPATIBILITY_SOURCE, lockCompatibilitySource } from "../../src/preflight/compatibility.ts";
import { VENDOR_SOURCE_IDENTITY, listVendoredFiles, loadVendorManifest } from "../../src/vendor/manifest.ts";
import { vendorRepoRoot } from "../vendor/root.ts";
import { BASELINE_COMMIT } from "../vendor/upstream.ts";

/**
 * Wiring census for the compatibility-source fact (pi-workflow-simulator#14).
 *
 * Design #7 sections 1 and 3 make the upstream baseline one identity that every
 * report must name. The dangerous failure is not a typo in one place - it is the
 * same fact *copied* into a second place, so the preflight and the report can
 * disagree about which baseline was vendored. These tests therefore do three
 * things a per-branch test cannot:
 *
 * 1. pin the one definition (`VENDOR_SOURCE_IDENTITY`) to the upstream baseline
 *    the provenance lane already verifies against the read-only checkout;
 * 2. enumerate every authored `src` file that spells the commit and require the
 *    census to equal the recorded one (a second copy fails here);
 * 3. prove the census domain, with a synthetic tree: a copy inside authored `src`
 *    is caught, and a copy in tests, docs or the verbatim vendored tree is out of
 *    domain by construction rather than by luck.
 */
const COMMIT = "d85cc77024c745df19a84ed5b676ae2327331091";
const ROOT = vendorRepoRoot();
/** Segments from `src` down to the verbatim tree, compared segment by segment. */
const VENDOR_SEGMENTS = ["vendor", "pi-subagents"] as const;

/**
 * Every authored `src` location allowed to spell the commit, with why. Anything
 * else is a second definition of one fact.
 */
const ALLOWED_COMMIT_MENTIONS: readonly { readonly path: string; readonly why: string }[] = [
  { path: "src/agents/frontmatter.ts", why: "A2 doc comment naming the upstream baseline its parser mirrors; prose, not identity" },
  // #95 S4b deleted MAX_SPAWN_BUDGET_SOURCE (zero consumers outside one test), which was
  // the only place src/agents/spawn-budget.ts spelled the commit. The census therefore
  // holds the surviving two: the A2 parser prose and the fact source.
  { path: "src/vendor/manifest.ts", why: "the fact source: VENDOR_SOURCE_IDENTITY.commit" },
];

/**
 * The exclusion is a path-prefix test, not a substring test: `src/xvendor/pi-subagents-notes/`
 * is authored code that merely looks like the vendored tree, and skipping it by
 * substring would silently move a real fact out of the census domain (review W-4).
 */
function inVendoredTree(segments: readonly string[]): boolean {
  return VENDOR_SEGMENTS.every((segment, index) => segments[index] === segment);
}

/** Authored `src` only: the verbatim vendored tree carries upstream bytes, not our facts. */
function commitMentions(srcDir: string): string[] {
  const found: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const absolute = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (inVendoredTree(relative(srcDir, absolute).split(sep))) continue;
        walk(absolute);
      } else if (entry.isFile() && absolute.endsWith(".ts")) {
        if (readFileSync(absolute, "utf8").includes(COMMIT)) {
          found.push(`src/${relative(srcDir, absolute).split(sep).join("/")}`);
        }
      }
    }
  };
  walk(srcDir);
  return found.sort();
}

test("the identity is pinned to the upstream baseline and the preflight projection copies it", () => {
  assert.deepEqual(
    { ...COMPATIBILITY_SOURCE },
    { project: "pi-subagents", version: "0.82.0", commit: COMMIT, license: "MIT" },
    "the report-visible identity is exactly the design #7 baseline",
  );
  assert.equal(VENDOR_SOURCE_IDENTITY.commit, BASELINE_COMMIT, "the fact source and the provenance lane must name the same commit");
  assert.equal(VENDOR_SOURCE_IDENTITY.version, "0.82.0");
  assert.equal(VENDOR_SOURCE_IDENTITY.project, "pi-subagents");
  assert.equal(VENDOR_SOURCE_IDENTITY.license, "MIT");
});

test("exactly the recorded authored locations spell the commit", () => {
  assert.deepEqual(commitMentions(join(ROOT, "src")), ALLOWED_COMMIT_MENTIONS.map((entry) => entry.path).sort());
  assert.equal(
    readFileSync(join(ROOT, "src/preflight/compatibility.ts"), "utf8").includes(COMMIT),
    false,
    "the preflight must read the fact source, never restate it",
  );
});

test("the census domain is authored src, proven with a synthetic tree", () => {
  const root = mkdtempSync(join("/mnt/tmp", "pws-census-"));
  try {
    const write = (path: string, content: string): void => {
      const absolute = join(root, path);
      mkdirSync(dirname(absolute), { recursive: true });
      writeFileSync(absolute, content);
    };
    write("src/contracts/leak.ts", `export const COMMIT = "${COMMIT}";\n`);
    write("src/vendor/pi-subagents/workflows/kernel.ts", COMMIT);
    write("src/xvendor/pi-subagents-notes/leak.ts", COMMIT);
    write("test/leak.test.ts", `const commit = "${COMMIT}";\n`);
    write("docs/evidence/raw.md", COMMIT);
    write("src/contracts/clean.ts", "export const COMMIT_FREE = 1;\n");

    assert.deepEqual(
      commitMentions(join(root, "src")),
      ["src/contracts/leak.ts", "src/xvendor/pi-subagents-notes/leak.ts"],
      "in-domain copies are caught - including a directory that only looks vendored - while the real vendored tree is not",
    );
    assert.deepEqual(
      commitMentions(join(root, "src")).filter((path) => path.startsWith(`src/${VENDOR_SEGMENTS.join("/")}/`)),
      [],
      "the domain-out control: the verbatim tree's copy is the only one excluded",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the lock accepts the committed manifest and fails closed on every drift", () => {
  const manifest = loadVendorManifest();
  const files = listVendoredFiles();
  assert.deepEqual(lockCompatibilitySource({ candidate: COMPATIBILITY_SOURCE, manifest, files }).problems, []);

  const tamperedFiles = files.map((file, index) => (index === 0 ? { ...file, sha256: "f".repeat(64) } : file));
  const tampered = lockCompatibilitySource({ candidate: COMPATIBILITY_SOURCE, manifest, files: tamperedFiles });
  assert.equal(tampered.ok, false);
  assert.ok(tampered.problems.some((problem) => /vendored digest mismatch/u.test(problem)), tampered.problems.join("; "));

  const missing = lockCompatibilitySource({ candidate: COMPATIBILITY_SOURCE, manifest, files: files.slice(1) });
  assert.equal(missing.ok, false);
  assert.ok(missing.problems.some((problem) => /missing vendored file/u.test(problem)));

  const claim = lockCompatibilitySource({ candidate: { ...COMPATIBILITY_SOURCE, commit: "0".repeat(40) }, manifest, files });
  assert.equal(claim.ok, false);
  assert.ok(claim.problems.some((problem) => /compatibilitySource\.commit/u.test(problem)));

  const noBytes = lockCompatibilitySource({ candidate: COMPATIBILITY_SOURCE, manifest: [], files: [] });
  assert.equal(noBytes.ok, false);
  assert.ok(noBytes.problems.some((problem) => /names no upstream file/u.test(problem)), "a source claim needs bytes behind it");

  const notRelative = lockCompatibilitySource({
    candidate: COMPATIBILITY_SOURCE,
    manifest: [
      {
        role: "vendored",
        upstreamPath: "/etc/passwd",
        upstreamSha256: "a".repeat(64),
        vendoredPath: "src/vendor/pi-subagents/x.ts",
        transformedRegion: "verbatim",
        vendoredSha256: "a".repeat(64),
      },
    ],
    files: [{ path: "src/vendor/pi-subagents/x.ts", sha256: "a".repeat(64) }],
  });
  assert.equal(notRelative.ok, false);
  assert.ok(notRelative.problems.some((problem) => /repository-relative POSIX path/u.test(problem)));
});
