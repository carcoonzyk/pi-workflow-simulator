import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ReleaseError } from "./errors.mjs";

/**
 * Public-tree census rebuild and re-sign (pi-workflow-simulator#157, decision #156 (a)).
 *
 * The export-surface ledger classifies one specific measurement, and the public tree is a
 * different byte tree from the source repository (sanitised, renamed, pruned). Copying the
 * source ledger into it and hoping the bytes still match is not a signature; this module
 * rebuilds the census on the public tree and re-signs what the public guard itself derives:
 *
 * 1. the source ledger is verified first, so a source-side drift is never laundered by the
 *    public re-sign (`source-census-input-drift` / `source-baseline-drift`);
 * 2. `manifest.inputs` and `manifest.commandFingerprint` are re-derived by the public tree's
 *    own guard modules (`fingerprintInputs`, `deriveCommandFingerprint`);
 * 3. `censusChange.evidence[].sha256` is re-signed against the public evidence bytes;
 * 4. the baseline shards are rebuilt canonically from their records and
 *    `manifest.baselinePopulation` is re-signed with the guard's own `populationOf`;
 * 5. the public entry (`scripts/check-export-surface.mjs`) runs a live census with
 *    `--baseline-ref` pointing at the pre-release anchor commit. Any diagnostic, a skipped
 *    diff, or a rebuilt legend that disagrees with the live actionable set refuses the
 *    build by name; nothing is "regenerated and accepted".
 *
 * The anchor commit is created by the generator before this module runs: it carries the
 * public tree as it stood **before** the re-sign, so the guard compares the release ledger
 * with a committed copy that predates it (#97) instead of with itself.
 */
export const PUBLIC_ANCHOR_REF = "refs/anchors/pre-release";

const REGISTRY = "config/export-surface";
const MANIFEST_PATH = `${REGISTRY}/manifest.json`;
const GUARD_ENTRY = "scripts/check-export-surface.mjs";
const REPORT_NAME = ".release-census-report.json";

/** The public guard's own pure modules are the oracle; no second hash implementation. */
const SIGNATURE_PROBE = [
  "const fs = await import('node:fs');",
  "const manifest = JSON.parse(fs.readFileSync('./config/export-surface/manifest.json', 'utf8'));",
  "const { deriveCommandFingerprint } = await import('./scripts/export-surface/census.mjs');",
  "const { fingerprintInputs } = await import('./scripts/export-surface/fingerprint.mjs');",
  "const measured = fingerprintInputs({ root: '.', files: Object.keys(manifest.inputs) });",
  "const commandFingerprint = deriveCommandFingerprint(manifest.issueKinds, manifest.profiles, manifest.censusBuild);",
  "process.stdout.write(JSON.stringify({ inputsOk: measured.ok, digests: measured.ok ? measured.digests : null, diagnostics: measured.ok ? [] : measured.diagnostics, commandFingerprint }));",
].join("\n");

const POPULATION_PROBE = [
  "const fs = await import('node:fs');",
  "const payload = JSON.parse(fs.readFileSync(0, 'utf8'));",
  "const { populationOf } = await import('./scripts/export-surface/baseline.mjs');",
  "process.stdout.write(JSON.stringify(populationOf(payload.records)));",
].join("\n");

function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function publicPath(outDir, relative) {
  return join(outDir, ...relative.split("/"));
}

function runNodeProbe(cwd, script, input) {
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    cwd,
    encoding: "utf8",
    input,
    timeout: 60_000,
    maxBuffer: 8 * 1024 * 1024,
  });
  if (result.error !== undefined) {
    throw new ReleaseError("census-probe-failed", `could not evaluate the public census modules: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new ReleaseError("census-probe-failed", `evaluating the public census modules failed: ${(result.stderr ?? "").trim()}`);
  }
  return JSON.parse(result.stdout);
}

function parseManifest(manifestBuffer, label, code) {
  let manifest;
  try {
    manifest = JSON.parse(manifestBuffer.toString("utf8"));
  } catch (error) {
    throw new ReleaseError(code, `${label} is not JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  const inputs = manifest?.inputs;
  if (inputs === null || typeof inputs !== "object" || Array.isArray(inputs)) {
    throw new ReleaseError(code, `${label} does not declare an inputs map`);
  }
  return manifest;
}

function parseShardRecords(buffer, label, shard) {
  const records = [];
  for (const [index, line] of buffer.toString("utf8").split("\n").entries()) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    let record;
    try {
      record = JSON.parse(trimmed);
    } catch {
      throw new ReleaseError("public-census-ledger-invalid", `${label} ${shard}:${index + 1} is not JSON`);
    }
    if (typeof record?.identity !== "string") {
      throw new ReleaseError("public-census-ledger-invalid", `${label} ${shard}:${index + 1} has no identity`);
    }
    records.push(record);
  }
  return records;
}

/**
 * Verify the source ledger before releasing it: the committed manifest must bind the source
 * tree's own bytes and baseline population. Only the public transformation may then move
 * anything, and only the re-sign below may write the public signature.
 */
export function verifySourceCensus({ sourceFiles, probeDir }) {
  const manifestBuffer = sourceFiles.get(MANIFEST_PATH);
  if (manifestBuffer === undefined) return null;
  const manifest = parseManifest(manifestBuffer, `source ${MANIFEST_PATH}`, "source-census-manifest-invalid");
  for (const [file, declared] of Object.entries(manifest.inputs)) {
    const buffer = sourceFiles.get(file);
    if (buffer === undefined) {
      throw new ReleaseError("source-census-input-drift", `the source ledger binds ${file}, which is not in the source tree`);
    }
    const actual = sha256(buffer);
    if (actual !== declared) {
      throw new ReleaseError(
        "source-census-input-drift",
        `source ${file} hashes to ${actual} but manifest.inputs declares ${String(declared)}; sign the source census (npm run gate) before releasing it`,
      );
    }
  }
  const records = [];
  for (const shard of Array.isArray(manifest.baselineShards) ? manifest.baselineShards : []) {
    const buffer = sourceFiles.get(`${REGISTRY}/${String(shard)}`);
    if (buffer === undefined) {
      throw new ReleaseError("source-baseline-drift", `the source manifest declares a missing shard: ${String(shard)}`);
    }
    records.push(...parseShardRecords(buffer, "source", String(shard)));
  }
  if (!existsSync(join(probeDir, "scripts", "export-surface", "baseline.mjs"))) {
    throw new ReleaseError("source-census-guard-missing", "the source ledger exists but the public tree carries no export-surface guard to evaluate it");
  }
  const population = runNodeProbe(probeDir, POPULATION_PROBE, JSON.stringify({ records }));
  const declared = manifest.baselinePopulation;
  if (declared === null || typeof declared !== "object" || declared.count !== population.count || declared.digest !== population.digest) {
    throw new ReleaseError(
      "source-baseline-drift",
      `source manifest.baselinePopulation is ${JSON.stringify(declared)} but the source shards hash to ${JSON.stringify(population)}; re-sign the source ledger before releasing`,
    );
  }
  return manifest;
}

function rebuildShards(outDir, shards) {
  const rebuilt = new Map();
  const records = [];
  const seen = new Set();
  for (const shard of shards) {
    const file = publicPath(outDir, `${REGISTRY}/${String(shard)}`);
    if (!existsSync(file)) {
      throw new ReleaseError("public-census-ledger-invalid", `manifest declares a shard that is missing from the public tree: ${String(shard)}`);
    }
    const parsed = parseShardRecords(readFileSync(file), "public", String(shard));
    for (const record of parsed) {
      if (seen.has(record.identity)) {
        throw new ReleaseError("public-census-ledger-invalid", `identity is declared twice in the public ledger: ${record.identity}`);
      }
      seen.add(record.identity);
      records.push(record);
    }
    parsed.sort((left, right) => (left.identity < right.identity ? -1 : left.identity > right.identity ? 1 : 0));
    rebuilt.set(String(shard), parsed.length === 0 ? "" : `${parsed.map((record) => JSON.stringify(record)).join("\n")}\n`);
  }
  return { shards: rebuilt, records };
}

function runPublicGuard({ outDir, repoRoot, anchorRef }) {
  const modules = join(repoRoot, "node_modules");
  if (!existsSync(modules)) {
    throw new ReleaseError("public-census-unavailable", `the public census needs ${modules} to run the guard; run npm ci in the source repository first`);
  }
  const link = join(outDir, "node_modules");
  const reportPath = join(outDir, REPORT_NAME);
  symlinkSync(modules, link, "dir");
  try {
    const result = spawnSync(
      process.execPath,
      [GUARD_ENTRY, "--root", outDir, "--report", reportPath, "--baseline-ref", anchorRef],
      { cwd: outDir, encoding: "utf8", timeout: 180_000, maxBuffer: 16 * 1024 * 1024 },
    );
    if (result.error !== undefined) {
      throw new ReleaseError("public-census-failed", `could not run the public census guard: ${result.error.message}`);
    }
    if (!existsSync(reportPath)) {
      throw new ReleaseError("public-census-failed", `the public census guard wrote no report: ${(result.stderr ?? "").trim()}`);
    }
    return { status: result.status, report: JSON.parse(readFileSync(reportPath, "utf8")) };
  } finally {
    if (existsSync(link)) unlinkSync(link);
    rmSync(reportPath, { force: true });
  }
}

/** Remove build output, probe symlinks and any other file the guard run left behind. */
function pruneUnexpected(root, expectedPaths) {
  const keep = new Set(expectedPaths);
  const walk = (relativeDir) => {
    const absoluteDir = relativeDir.length === 0 ? root : publicPath(root, relativeDir);
    for (const entry of readdirSync(absoluteDir, { withFileTypes: true })) {
      const rel = relativeDir.length === 0 ? entry.name : `${relativeDir}/${entry.name}`;
      if (rel === ".git") continue;
      const absolute = join(absoluteDir, entry.name);
      if (entry.isDirectory()) {
        walk(rel);
        if (readdirSync(absolute).length === 0) rmSync(absolute, { recursive: true, force: true });
      } else if (!keep.has(rel)) {
        if (lstatSync(absolute).isSymbolicLink()) unlinkSync(absolute);
        else rmSync(absolute, { force: true });
      }
    }
  };
  walk("");
}

/**
 * Rebuild and re-sign the public tree's census against the public guard's own measurement.
 * Returns `null` when the tree carries no export-surface manifest (fixture repositories).
 */
export function rebuildPublicCensus({ outDir, repoRoot, anchorRef, expectedPaths }) {
  const manifestFile = publicPath(outDir, MANIFEST_PATH);
  if (!existsSync(manifestFile)) return null;
  const manifest = parseManifest(readFileSync(manifestFile), `public ${MANIFEST_PATH}`, "public-census-manifest-invalid");

  const signatures = runNodeProbe(outDir, SIGNATURE_PROBE);
  if (signatures.inputsOk !== true) {
    throw new ReleaseError(
      "public-census-input-missing",
      `the public tree cannot measure every declared census input: ${JSON.stringify(signatures.diagnostics ?? [])}`,
    );
  }
  for (const item of manifest.censusChange?.evidence ?? []) {
    const evidenceFile = publicPath(outDir, String(item.path));
    if (!existsSync(evidenceFile)) {
      throw new ReleaseError("public-census-refused", `censusChange evidence is missing from the public tree: ${String(item.path)}`);
    }
    item.sha256 = sha256(readFileSync(evidenceFile));
  }
  const shards = Array.isArray(manifest.baselineShards) ? manifest.baselineShards : [];
  const rebuilt = rebuildShards(outDir, shards);
  const population = runNodeProbe(outDir, POPULATION_PROBE, JSON.stringify({ records: rebuilt.records }));

  manifest.inputs = signatures.digests;
  manifest.commandFingerprint = signatures.commandFingerprint;
  manifest.baselinePopulation = population;
  for (const [shard, text] of rebuilt.shards) writeFileSync(publicPath(outDir, `${REGISTRY}/${shard}`), text);
  writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);

  try {
    const run = runPublicGuard({ outDir, repoRoot, anchorRef });
    const report = run.report;
    if (run.status !== 0 || report.diagnostics.length > 0 || report.diff?.status !== "applied") {
      const detail = (report.diagnostics ?? [])
        .map((item) => `${item.code}:${item.identity ?? item.where ?? item.input ?? ""}`)
        .join(", ");
      throw new ReleaseError(
        "public-census-refused",
        `the public census does not match the rebuilt ledger (status ${String(run.status)}; diff ${String(report.diff?.status ?? "missing")}; diagnostics: ${detail || "none"})`,
      );
    }
    const actionable = report.census.findings
      .filter((finding) => finding.classification === "actionable")
      .map((finding) => finding.identity)
      .sort();
    const recorded = rebuilt.records.map((record) => record.identity).sort();
    if (actionable.join("\0") !== recorded.join("\0")) {
      throw new ReleaseError(
        "public-census-ledger-drift",
        `rebuilt ledger [${recorded.join(", ")}] does not equal the live actionable census [${actionable.join(", ")}]`,
      );
    }
    return {
      status: "re-signed",
      findings: report.summary.findingsTotal,
      actionable: actionable.length,
      baselineCount: population.count,
      baselineDigest: population.digest,
      inputs: Object.keys(signatures.digests).length,
      commandFingerprint: signatures.commandFingerprint,
      anchor: { status: report.registry.baseline?.anchor?.status ?? "unknown", ref: anchorRef },
    };
  } finally {
    pruneUnexpected(outDir, expectedPaths);
  }
}
