#!/usr/bin/env node
/**
 * `check:exports` guard entry — the only public surface of the export-governance
 * kernel (pi-workflow-simulator#91; mechanism ADR #89).
 *
 * Deliberately thin: argument parsing, orchestration and exit status only. Everything
 * that decides something lives in `scripts/export-surface/*.mjs`, so the decisions are
 * testable without a subprocess and this file stays a map of the pipeline.
 *
 * Exit status: 0 = clean, 1 = at least one diagnostic, 2 = usage error.
 *
 * A repository without `config/export-surface` reports REGISTRY_MISSING rather than
 * pretending to be clean, and an unprepared measurement tree reports
 * CENSUS_BUILD_STATE_UNAVAILABLE rather than classifying a caller-dependent population.
 */
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

// The artifact root is the simulator's single source of truth (pi-workflow-simulator#105):
// this guard writes its machine report under the same tree, so a second literal here would
// be a second answer to "where does a run put its evidence".
import { ARTIFACTS_SUBDIR } from "../src/report/layout.ts";

import { compareBaseline, populationOf, readCommittedBaseline } from "./export-surface/baseline.mjs";
import { resolveBaselineAnchor } from "./export-surface/anchor.mjs";
import { prepareStage } from "./export-surface/build-state.mjs";
import { classifyFindings, resolveContractSurface } from "./export-surface/classify.mjs";
import { loadProductionCascade, productionCascadeReport } from "./export-surface/cascade.mjs";
import { collectCensus, deriveCommandFingerprint, detectKnipVersion } from "./export-surface/census.mjs";
import { diffFindings } from "./export-surface/diff.mjs";
import { applyReanchors } from "./export-surface/reanchor.mjs";
import { diagnostic } from "./export-surface/errors.mjs";
import { compareFingerprints, fingerprintInputs } from "./export-surface/fingerprint.mjs";
import { runExceptionProbes } from "./export-surface/probe.mjs";
import { loadRegistry } from "./export-surface/registry.mjs";
import { buildReport, formatConsole, writeReportFile } from "./export-surface/report.mjs";

const USAGE = `usage: node scripts/check-export-surface.mjs [options]

  --root <dir>            repository root to measure (default: cwd)
  --registry <dir>        ledger directory (default: <root>/config/export-surface)
  --report <file>         machine report path (default: <root>/${ARTIFACTS_SUBDIR}/export-surface/report.json)
  --knip-bin <path>       knip executable (default: <root>/node_modules/.bin/knip)
  --knip-version <semver> trust this version instead of asking the binary (diagnostics/replay)
  --replay <dir>          read <dir>/default.json and <dir>/production.json instead of running knip
  --baseline-ref <ref>    commit the actionable baseline is anchored to
                          (default: PWS_EXPORT_BASELINE_REF, else git merge-base HEAD origin/main)
  --help                  print this text`;

const VALUE_FLAGS = new Set(["root", "registry", "report", "knip-bin", "knip-version", "replay", "baseline-ref"]);

/** Inputs a ledger must bind for the census to be pinned at all. */
const REQUIRED_BINDS = ["package.json", "knip.json"];

/**
 * @param {readonly string[]} argv
 */
function parseArgs(argv) {
  /** @type {Record<string, string>} */
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === "--help" || token === "-h") return { ok: true, help: true, options };
    if (!token.startsWith("--")) return { ok: false, message: `unexpected argument: ${token}` };
    const name = token.slice(2);
    if (!VALUE_FLAGS.has(name)) return { ok: false, message: `unknown option: ${token}` };
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) return { ok: false, message: `option ${token} needs a value` };
    options[name] = value;
    index += 1;
  }
  return { ok: true, help: false, options };
}

/**
 * @param {Record<string, string>} options
 */
function residency(options) {
  const root = resolve(options.root ?? process.cwd());
  return {
    root,
    registryDir: resolve(options.registry ?? join(root, "config", "export-surface")),
    reportPath: resolve(options.report ?? join(root, ARTIFACTS_SUBDIR, "export-surface", "report.json")),
    knipBin: resolve(options["knip-bin"] ?? join(root, "node_modules", ".bin", "knip")),
    baselineRef: options["baseline-ref"],
    replayDir: options.replay === undefined ? undefined : resolve(options.replay),
    knipVersionOverride: options["knip-version"],
  };
}

/**
 * @param {Record<string, string>} options
 */
function run(options) {
  const where = residency(options);
  /** @type {object[]} */
  const diagnostics = [];

  let knipVersion = null;
  let knipVersionSource = "unavailable";
  if (where.knipVersionOverride !== undefined) {
    knipVersion = where.knipVersionOverride;
    knipVersionSource = "override";
  } else {
    const detected = detectKnipVersion({ root: where.root, knipBin: where.knipBin });
    if (detected.ok) {
      knipVersion = detected.version;
      knipVersionSource = "detected";
    } else {
      diagnostics.push(detected.diagnostic);
    }
  }

  // The ledger is read first: the census may not run until the tree is prepared (#100).
  const registry = loadRegistry({ registryDir: where.registryDir });
  diagnostics.push(...registry.diagnostics);

  // Canonical preparation (#100): knip resolves package.json's published targets only when
  // the compiled files exist, so one HEAD measured default 57 after a build and 75 without
  // one. Unprepared is a named failure that skips classification, never a population.
  const buildState = prepareStage({ root: where.root, registry, replayDir: where.replayDir, env: process.env });
  diagnostics.push(...buildState.diagnostics);

  // Preparation never runs the census: an unprepared tree would sample the caller's state.
  const census = buildState.ok
    ? collectCensus({ root: where.root, knipBin: where.knipBin, replayDir: where.replayDir })
    : { findings: [], profiles: {}, diagnostics: [] };
  diagnostics.push(...census.diagnostics);

  // Exception evidence (#99): every audited exception proves its runtime path with a read-only
  // probe and names exactly the consumers the tree reaches it through. An exception that cannot
  // be proven is not a legal category, so it must fail by name even when the census is clean.
  // The default is `ok: false` on purpose: "0 probes, ok" would read as a clean pass where
  // nothing was proven (#99 review N7).
  let probes = { ok: false, results: [], diagnostics: [] };
  if (registry.ok) {
    probes = runExceptionProbes({ root: where.root, exceptions: registry.exceptions });
    diagnostics.push(...probes.diagnostics);
  }

  let fingerprint = { ok: false, reason: "no ledger manifest" };
  if (registry.manifest !== null) {
    const declared = registry.manifest.inputs;
    // The manifest must bind the two files that decide what is scanned at all; a ledger
    // that forgot them would classify a population it never fingerprinted.
    const unbound = REQUIRED_BINDS.filter((file) => declared[file] === undefined);
    if (unbound.length > 0) {
      for (const file of unbound) {
        diagnostics.push(
          diagnostic("CENSUS_INPUT_CHANGED", `ledger manifest does not bind \`${file}\`, so the census is unpinned`, {
            input: file,
            bound: Object.keys(declared).sort(),
          }),
        );
      }
    }
    const measured = fingerprintInputs({ root: where.root, files: Object.keys(declared) });
    if (measured.ok === false) {
      diagnostics.push(...measured.diagnostics);
      fingerprint = { ok: false, reason: "declared inputs are not measurable" };
    } else {
      const mismatches = compareFingerprints({
        declared,
        actual: measured.digests,
        declaredKnipVersion: registry.manifest.knipVersion,
        actualKnipVersion: knipVersion ?? "unknown",
        declaredCommandFingerprint: registry.manifest.commandFingerprint,
        actualCommandFingerprint: deriveCommandFingerprint(undefined, undefined, registry.manifest.censusBuild ?? null),
      });
      diagnostics.push(...mismatches);
      fingerprint = { ok: mismatches.length === 0 && unbound.length === 0, declared, actual: measured.digests };
    }
  }

  const surface = resolveContractSurface({ root: where.root });
  if (surface.ok === false) diagnostics.push(...surface.diagnostics);

  // The actionable baseline is signed in the manifest and anchored to a commit that
  // predates this change: growth is a broken ledger, not a classification input (#89
  // section 4), and "no usable anchor" is a named failure rather than an empty delta (#97).
  let baseline = { signed: null, actual: { count: 0, digest: "" }, anchor: { status: "unavailable", ref: "", resolvedBy: "unknown", added: [], removed: [] } };
  let baselineIntact = true;
  let baselineCodes = [];
  if (registry.manifest !== null) {
    const actual = populationOf(registry.baseline);
    const resolved = resolveBaselineAnchor({ root: where.root, explicitRef: where.baselineRef, env: process.env });
    const anchor = readCommittedBaseline({
      root: where.root,
      registryDir: where.registryDir,
      anchor: resolved,
      shards: registry.manifest.baselineShards,
    });
    const signed = registry.manifest.baselinePopulation ?? null;
    const compared = compareBaseline({ signed, actual, records: registry.baseline, anchor });
    diagnostics.push(...compared.diagnostics);
    baselineCodes = compared.diagnostics.map((item) => item.code);
    baselineIntact = compared.diagnostics.length === 0;
    baseline = {
      signed,
      actual,
      anchor: {
        status: anchor.status,
        ref: anchor.ref,
        resolvedBy: anchor.resolvedBy,
        added: compared.added,
        removed: compared.removed,
        ...(anchor.reason === undefined ? {} : { reason: anchor.reason }),
      },
    };
  }

  // #101: the production cascade is *derived* (a consumer walk over the shipped tree) and
  // *frozen* (named one identity at a time in manifest.productionCascade). It is computed
  // before the diff because classification needs it, and its own diagnostics are failures:
  // an enrolled identity that lost its consumer set must be refused, not silently absorbed.
  let cascade = { ok: true, diagnostics: [], records: new Map(), candidates: new Set(), derived: new Map(), counts: { enrolled: 0, candidates: 0 }, unusedFiles: null };
  if (buildState.ok && registry.ok) {
    cascade = loadProductionCascade({ root: where.root, manifest: registry.manifest, findings: census.findings, profiles: census.profiles });
    diagnostics.push(...cascade.diagnostics);
  }

  const censusTrustworthy = !census.diagnostics.some((item) => item.code.startsWith("CENSUS_"));
  // `buildState.ok` is a first-class gate: an unprepared tree must never be classified,
  // whether it failed on a missing contract, a failed build or a surviving clean-probe.
  const diffReady = buildState.ok && censusTrustworthy && registry.ok && fingerprint.ok && surface.ok && baselineIntact && cascade.ok;
  let assignments = new Map();
  let diff = { status: "skipped", reason: "" };
  let counts = { legal: 0, actionable: 0, unclassified: 0, newFindings: 0, contractExpansion: 0, newProfile: 0 };
  let reanchor = null;
  if (diffReady) {
    const reanchored = applyReanchors({ reanchors: registry.reanchors, baseline: registry.baseline, findings: census.findings });
    diagnostics.push(...reanchored.diagnostics);
    reanchor = reanchored.accounting;
    // A reanchor that changes the ledger size is not a ratchet step but a broken ledger, so
    // it must not be classified: the report keeps the named code and skips the diff.
    const neutral = !reanchored.diagnostics.some((item) => item.code === "REANCHOR_NET_INCREASE" || item.code === "REANCHOR_NET_DECREASE");
    if (!neutral) {
      diff = { status: "skipped", reason: "reanchors did not keep the ledger net-neutral (see REANCHOR_NET_* diagnostics)" };
    } else {
      assignments = classifyFindings({
        findings: census.findings,
        contract: registry.contract,
        exceptions: registry.exceptions,
        baseline: reanchored.records,
        vendorParity: registry.manifest.vendorParity ?? [],
        surface,
        cascade,
      });
      const compared = diffFindings({
        assignments,
        baseline: reanchored.records,
        exceptions: registry.exceptions,
        reanchorInvolved: reanchored.involved,
      });
      diagnostics.push(...compared.diagnostics);
      counts = compared.counts;
      diff = { status: "applied", reason: "" };
    }
  } else {
    diff = {
      status: "skipped",
      reason: skipReason({ buildOk: buildState.ok, censusTrustworthy, registry, fingerprint, surface, baselineIntact, baselineCodes, cascadeOk: cascade.ok }),
    };
  }

  const report = buildReport({
    root: where.root,
    registryDir: where.registryDir,
    reportPath: where.reportPath,
    knipVersion,
    knipVersionSource,
    censusSource: where.replayDir === undefined ? "live" : "replay",
    build: buildState.receipt,
    profiles: census.profiles,
    findings: census.findings,
    assignments,
    registry,
    baseline,
    reanchor,
    fingerprint,
    diff,
    counts,
    probes,
    productionCascade: productionCascadeReport(cascade),
    diagnostics,
  });

  const written = writeReportFile(where.reportPath, report);
  process.stdout.write(`${formatConsole(report)}\n`);
  if (!written) return 1;
  return report.summary.diagnosticsTotal === 0 ? 0 : 1;
}

/**
 * @param {{ buildOk: boolean, censusTrustworthy: boolean, registry: object, fingerprint: object, surface: object, baselineIntact: boolean, baselineCodes: readonly string[], cascadeOk: boolean }} state
 */
function skipReason(state) {
  if (!state.buildOk) return "the canonical census build state is unavailable (see CENSUS_BUILD_STATE_UNAVAILABLE)";
  if (!state.censusTrustworthy) return "the census is not trustworthy (see CENSUS_* diagnostics)";
  if (!state.registry.ok) return "the ledger is invalid or missing (see REGISTRY_* diagnostics)";
  if (state.cascadeOk === false) return "the production-cascade ledger no longer matches the tree (see PRODUCTION_CASCADE_* diagnostics)";
  if (state.baselineCodes.includes("BASELINE_ANCHOR_UNAVAILABLE")) {
    return "the actionable baseline has no usable anchor commit (see BASELINE_ANCHOR_UNAVAILABLE)";
  }
  if (!state.baselineIntact) return "the actionable baseline changed without a reviewed re-sign (see BASELINE_MUTATED)";
  if (!state.fingerprint.ok) return "input fingerprints do not match the ledger manifest";
  return "the published contract surface could not be resolved";
}

const invokedDirectly = process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (invokedDirectly) {
  const parsed = parseArgs(process.argv.slice(2));
  if (parsed.ok === false) {
    process.stderr.write(`export-surface: ${parsed.message}\n\n${USAGE}\n`);
    process.exitCode = 2;
  } else if (parsed.help) {
    process.stdout.write(`${USAGE}\n`);
    process.exitCode = 0;
  } else {
    process.exitCode = run(parsed.options);
  }
}
