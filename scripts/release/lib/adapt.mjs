import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ReleaseError } from "./errors.mjs";

/**
 * Public-tree adaptation (pi-workflow-simulator#157, decision #156 option (a)).
 *
 * The internal tests stay untouched; the release generator adapts the three groups the
 * public layout changes, and every rule is anchored so a drifted source test refuses the
 * build by name instead of silently shipping a stale assertion:
 *
 * A layout   - `scenarios/` ships only `catalog/`, drafts and candidates stay in the
 *              source repository, and `scenarios/README.md` says so;
 * B census   - the export-surface guard anchors at `origin/main` (created by the public
 *              repository) and the build-state test anchors at the measurement copy's own
 *              branch instead of a commit that exists only in the source history;
 * C provenance - the rename map renames catalog paths and re-pins target digests, so the
 *              frozen `ALL_LEGS` projection digest is re-signed, the sorted provenance
 *              expectation is re-ordered, and the frozen authoring fixture keeps its
 *              authoring-time bytes (its digest is named in the file name and in provenance).
 */
const HERE = dirname(fileURLToPath(import.meta.url));
const TEMPLATE_DIR = join(HERE, "..", "templates");

export const PUBLIC_SCENARIOS_README_PATH = "scenarios/README.md";

/** Source paths whose bytes are signed evidence: rename/sanitize must leave them alone. */
export const FROZEN_EVIDENCE_PATHS = new Set(["test/scenario/fixtures/wayfinder-loop.authoring-6dd0d016.js"]);

const HASH_NAMED_FIXTURE = /\.authoring-([0-9a-f]{8,64})\.[A-Za-z0-9]+$/u;

const LEDGER_TEST = "test/docs/ledger-carrier-axis.test.ts";
const LEDGER_MODULE = "docs/incidents/ledger.ts";
const FROZEN_IDS_BLOCK = /const FROZEN_LEG_IDS: readonly string\[\] = \[([\s\S]*?)\n\];/u;
const FROZEN_PROJECTION_LINE = /const FROZEN_PROJECTION_SHA256 = "[0-9a-f]{64}";/u;

function template(name) {
  return readFileSync(join(TEMPLATE_DIR, name), "utf8");
}

function adaptMissing(rule, file, detail) {
  return new ReleaseError("adapt-anchor-missing", `${rule}: ${file}: ${detail}`);
}

function uniqueIndex(file, rule, text, marker, kind) {
  const index = text.indexOf(marker);
  if (index === -1) throw adaptMissing(rule, file, `${kind} not found: ${JSON.stringify(marker.slice(0, 80))}`);
  if (text.indexOf(marker, index + 1) !== -1) {
    throw new ReleaseError("adapt-anchor-ambiguous", `${rule}: ${file}: ${kind} matched more than once`);
  }
  return index;
}

function replaceLiteral(file, rule, text, oldText, newText) {
  const index = uniqueIndex(file, rule, text, oldText, "anchor");
  return `${text.slice(0, index)}${newText}${text.slice(index + oldText.length)}`;
}

function replaceSlice(file, rule, text, startMarker, endMarker, replacement, includeEnd = false) {
  const start = uniqueIndex(file, rule, text, startMarker, "start marker");
  const end = uniqueIndex(file, rule, text, endMarker, "end marker");
  if (end < start) throw adaptMissing(rule, file, "end marker precedes the start marker");
  const after = includeEnd ? end + endMarker.length : end;
  return `${text.slice(0, start)}${replacement}${text.slice(after)}`;
}

function adaptExisting(files, file, mutate) {
  const buffer = files.get(file);
  if (buffer === undefined) return false;
  const text = buffer.toString("utf8");
  const next = mutate(text);
  if (next !== text) files.set(file, Buffer.from(next, "utf8"));
  return true;
}

/** The frozen fixture is named after the first bytes of its digest; verify it is still intact. */
export function assertFrozenEvidenceDigest(path, buffer) {
  const match = HASH_NAMED_FIXTURE.exec(path);
  if (match === null) return;
  const digest = createHash("sha256").update(buffer).digest("hex");
  if (!digest.startsWith(match[1])) {
    throw new ReleaseError(
      "frozen-evidence-digest-mismatch",
      `${path} is frozen evidence named after digest ${match[1]}, but its bytes hash to ${digest}`,
    );
  }
}

function adaptScenariosLayout(files) {
  const file = "test/guards/scenarios-layout.test.ts";
  adaptExisting(files, file, (text) => {
    let next = text;
    next = replaceLiteral(
      file,
      "layout-top-level",
      next,
      'const TOP_LEVEL = ["candidates", "catalog", "drafts"] as const;',
      'const TOP_LEVEL = ["catalog"] as const;',
    );
    next = replaceLiteral(
      file,
      "layout-entries",
      next,
      '  const entries = readdirSync(SCENARIOS)\n    .filter((name) => !name.startsWith("."))\n    .sort();\n  assert.deepEqual(\n    [...entries],\n    [...TOP_LEVEL],',
      '  const entries = readdirSync(SCENARIOS, { withFileTypes: true })\n    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))\n    .map((entry) => entry.name)\n    .sort();\n  assert.deepEqual(\n    [...entries],\n    [...TOP_LEVEL],',
    );
    next = replaceLiteral(
      file,
      "layout-title",
      next,
      'test("scenarios/ holds exactly the three lifecycle directories", () => {',
      'test("scenarios/ holds exactly the published catalog directory in the public tree", () => {',
    );
    next = replaceLiteral(
      file,
      "layout-message",
      next,
      '    "scenarios/ is the corpus: drafts, candidates and the published catalog",',
      '    "the public tree ships only the published catalog under scenarios/",',
    );
    return replaceSlice(
      file,
      "layout-readme-test",
      next,
      'test("every directory that does not ship says so in its own README", () => {',
      "  // The manifest is the single source of truth for packaging",
      template("scenarios-layout-public-test.txt"),
    );
  });
}

function adaptNoLegacyPath(files) {
  const file = "test/guards/no-legacy-scenario-path.test.ts";
  adaptExisting(files, file, (text) => {
    let next = text;
    next = replaceLiteral(
      file,
      "no-legacy-scenarios-readdir",
      next,
      '  const scenarios = readdirSync(join(ROOT, "scenarios"));',
      '  const scenarios = readdirSync(join(ROOT, "scenarios"), { withFileTypes: true })\n    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))\n    .map((entry) => entry.name)\n    .sort();',
    );
    return replaceLiteral(
      file,
      "no-legacy-scenarios-census",
      next,
      '    scenarios.filter((name) => !name.startsWith(".")).sort(),\n    ["candidates", "catalog", "drafts"],\n    "scenarios/ holds drafts, candidates and the published catalog, and nothing else",',
      '    scenarios,\n    ["catalog"],\n    "the public tree ships only the published catalog under scenarios/",',
    );
  });
}

function adaptWiringBoundary(files) {
  const file = "test/drafts/wiring-boundary.test.ts";
  adaptExisting(files, file, (text) =>
    replaceSlice(
      file,
      "wiring-draft-bodies",
      text,
      'test("draft bodies are tracked and only atomic-write fragments are ignored", (t) => {',
      '    assert.match(ignored.out, /\\.tmp/u, "the matching pattern names the fragment suffix it ignores");\n  }\n});\n',
      template("wiring-boundary-public-test.txt"),
      true,
    ),
  );
}

function adaptBuildStateAnchor(files) {
  const file = "test/guards/export-surface-build-state.test.ts";
  adaptExisting(files, file, (text) =>
    replaceLiteral(
      file,
      "build-state-anchor",
      text,
      'const BASE_REF = "227cff06f91230c1b5ac07fe0c3a361e8a7a0a80";',
      'const BASE_REF = "refs/heads/measurement";',
    ),
  );
}

function adaptProvenanceOrder(files) {
  const file = "test/scenario/r9-r13-pack-provenance.test.ts";
  adaptExisting(files, file, (text) => {
    const startMarker = "    [...carriersInheritingR9R13Pin()].sort(),\n    [\n";
    const start = uniqueIndex(file, "provenance-order", text, startMarker, "start marker");
    const bodyStart = start + startMarker.length;
    const endMarker = "\n    ],";
    const end = text.indexOf(endMarker, bodyStart);
    if (end === -1) throw adaptMissing("provenance-order", file, "end marker not found");
    const lines = text.slice(bodyStart, end).split("\n");
    if (lines.some((line) => !/^      "[^"]+",$/u.test(line))) {
      throw adaptMissing("provenance-order", file, "carrier expectation block is not a plain name list");
    }
    const names = [...text.slice(bodyStart, end).matchAll(/"([^"\n]+)"/gu)].map((match) => match[1]);
    if (names.length === 0) throw adaptMissing("provenance-order", file, "carrier expectation list is empty");
    const sorted = [...new Set(names)].sort();
    if (sorted.length !== names.length) throw adaptMissing("provenance-order", file, "carrier names are not unique");
    const replacement = sorted.map((name) => `      ${JSON.stringify(name)},`).join("\n");
    return `${text.slice(0, bodyStart)}${replacement}${text.slice(end)}`;
  });
}

/** Apply every static public-tree adaptation to the in-memory file map. */
export function applyPublicAdaptations(files) {
  files.set(PUBLIC_SCENARIOS_README_PATH, Buffer.from(template("scenarios-readme.md"), "utf8"));
  adaptScenariosLayout(files);
  adaptNoLegacyPath(files);
  adaptWiringBoundary(files);
  adaptBuildStateAnchor(files);
  adaptProvenanceOrder(files);
}

/**
 * Re-sign the frozen `ALL_LEGS` projection digest against the public tree itself.
 *
 * The projection is computed by evaluating the public tree's own `docs/incidents/ledger.ts`
 * (the same module the guard imports), with the source repository's installed modules
 * linked in for the duration of the evaluation and removed again before the commit.
 */
export function resignLedgerProjection({ outDir, repoRoot }) {
  const testPath = join(outDir, ...LEDGER_TEST.split("/"));
  if (!existsSync(testPath)) return null;
  const ledgerPath = join(outDir, ...LEDGER_MODULE.split("/"));
  if (!existsSync(ledgerPath)) {
    throw new ReleaseError("ledger-resign-unavailable", `${LEDGER_TEST} is present but ${LEDGER_MODULE} is missing`);
  }
  const modules = join(repoRoot, "node_modules");
  if (!existsSync(modules)) {
    throw new ReleaseError(
      "ledger-resign-unavailable",
      `${LEDGER_MODULE} cannot be evaluated without ${modules}; run npm ci in the source repository first`,
    );
  }
  const script = [
    "const { ALL_LEGS } = await import('./docs/incidents/ledger.ts');",
    "const { createHash } = await import('node:crypto');",
    "const projection = ALL_LEGS.map((leg) => ({ id: leg.id, scenarioPath: leg.scenarioPath, caseName: leg.caseName === undefined ? null : leg.caseName, verdict: leg.verdict, exitCode: leg.exitCode, targetSha256: leg.targetSha256 }));",
    "process.stdout.write(JSON.stringify({ ids: projection.map((leg) => leg.id), digest: createHash('sha256').update(JSON.stringify(projection), 'utf8').digest('hex') }));",
  ].join("\n");
  const link = join(outDir, "node_modules");
  symlinkSync(modules, link, "dir");
  let payload;
  try {
    const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
      cwd: outDir,
      encoding: "utf8",
      timeout: 120_000,
    });
    if (result.error !== undefined) {
      throw new ReleaseError("ledger-resign-failed", `could not evaluate ${LEDGER_MODULE}: ${result.error.message}`);
    }
    if (result.status !== 0) {
      throw new ReleaseError("ledger-resign-failed", `evaluating ${LEDGER_MODULE} failed: ${(result.stderr ?? "").trim()}`);
    }
    payload = JSON.parse(result.stdout);
  } finally {
    unlinkSync(link);
  }
  const text = readFileSync(testPath, "utf8");
  const idsMatch = FROZEN_IDS_BLOCK.exec(text);
  if (idsMatch === null) throw adaptMissing("ledger-projection-digest", LEDGER_TEST, "FROZEN_LEG_IDS block not found");
  const frozenIds = [...idsMatch[1].matchAll(/"([^"\n]+)"/gu)].map((match) => match[1]);
  if (frozenIds.join("\0") !== payload.ids.join("\0")) {
    throw new ReleaseError("ledger-resign-id-drift", `${LEDGER_TEST}: FROZEN_LEG_IDS no longer matches the public ALL_LEGS order`);
  }
  const line = FROZEN_PROJECTION_LINE.exec(text);
  if (line === null) throw adaptMissing("ledger-projection-digest", LEDGER_TEST, "FROZEN_PROJECTION_SHA256 line not found");
  const next = `${text.slice(0, line.index)}const FROZEN_PROJECTION_SHA256 = "${payload.digest}";${text.slice(line.index + line[0].length)}`;
  writeFileSync(testPath, next);
  return { digest: payload.digest };
}
