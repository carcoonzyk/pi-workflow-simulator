/**
 * Report assembly and console summary (pi-workflow-simulator#91; ADR #89 section 6).
 *
 * The machine report keeps **every** finding and **every** diagnostic. The console
 * prints a summary by stable code plus the path to the full report, and never a
 * "first N" slice: a reader must be able to tell "nothing else was found" from
 * "nothing else was printed".
 *
 * The report is deliberately timestamp-free so two runs over the same inputs agree. They
 * are not byte-identical: `census.runs[*].rawSha256` records the raw knip stdout, whose
 * byte order is unstable. Reproducibility is defined on the sorted population digest and
 * the diagnostics, which is what gate:repeat and the guards compare.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import { ERROR_CODES, countByCode, sortDiagnostics } from "./errors.mjs";
import { GOVERNED_KINDS, PROFILES } from "./identity.mjs";

/**
 * @param {object} input
 */
export function buildReport(input) {
  const diagnostics = sortDiagnostics(input.diagnostics);
  const findings = [...input.findings]
    .sort((left, right) => (left.identity === right.identity ? 0 : left.identity < right.identity ? -1 : 1))
    .map((finding) => ({
      identity: finding.identity,
      kind: finding.kind,
      module: finding.module,
      symbol: finding.symbol,
      ...(finding.namespace === undefined ? {} : { namespace: finding.namespace }),
      profiles: [...finding.profiles],
      classification: input.assignments.get(finding.identity)?.category ?? "unverified",
      positions: finding.diagnostics,
    }));
  const byCode = countByCode(diagnostics);
  return {
    tool: "pi-workflow-simulator:export-surface",
    schemaVersion: 1,
    root: input.root,
    registryDir: input.registryDir,
    reportPath: input.reportPath,
    census: {
      issueKinds: [...GOVERNED_KINDS],
      profiles: [...PROFILES],
      knipVersion: input.knipVersion,
      knipVersionSource: input.knipVersionSource,
      source: input.censusSource,
      runs: input.profiles,
      findings,
    },
    registry: {
      ok: input.registry.ok,
      manifest: input.registry.manifest,
      counts: {
        publicContract: input.registry.contract.length,
        exceptions: input.registry.exceptions.length,
        baseline: input.registry.baseline.length,
        reanchors: input.registry.reanchors.length,
      },
      // Declared vs visited shards: the report proves the loader read the whole ledger,
      // not a prefix of it (#89 section 2, "each declared shard must be read").
      shards: input.registry.shards,
      // Post-reanchor accounting: "the ledger may only shrink" is only checkable when the
      // size after the moves is observable (#89 section 4, reanchor is quantity-neutral).
      reanchor: input.reanchor,
      // Signed freeze + committed-copy anchor: proves the actionable population has an
      // upper bound and that a same-change append cannot pass unnoticed (#89 section 4).
      baseline: input.baseline,
    },
    fingerprint: input.fingerprint,
    diff: input.diff,
    summary: {
      findingsTotal: findings.length,
      diagnosticsTotal: diagnostics.length,
      profiles: Object.fromEntries(
        PROFILES.map((profile) => [profile, input.profiles[profile]?.findings ?? null]),
      ),
      byCode,
      ...input.counts,
    },
    diagnostics,
  };
}

/**
 * Console summary: grouped by stable code, with the full population stated and the
 * path to the untruncated report.
 *
 * @param {object} report
 */
export function formatConsole(report) {
  const lines = [];
  const runs = PROFILES.map((profile) => {
    const run = report.census.runs[profile];
    if (run === undefined) return `${profile}=missing`;
    if (run.status !== "measured") return `${profile}=${run.status}`;
    return `${profile}=${run.findings}`;
  }).join(" ");
  lines.push(
    `export-surface: knip ${report.census.knipVersion ?? "unknown"} (${report.census.knipVersionSource}) · source ${report.census.source} · ${runs} · findings ${report.summary.findingsTotal}`,
  );
  lines.push(
    `ledger: ${report.registry.ok ? "ok" : "invalid"} · contract ${report.registry.counts.publicContract} · exceptions ${report.registry.counts.exceptions} · baseline ${report.registry.counts.baseline} · reanchors ${report.registry.counts.reanchors}`,
  );
  lines.push(`fingerprint: ${report.fingerprint.ok ? "ok" : "mismatched"}`);
  if (report.diff.status !== "applied") lines.push(`diff: skipped (${report.diff.reason})`);
  else {
    lines.push(
      `findings: actionable ${report.summary.actionable} · legal ${report.summary.legal} · new ${report.summary.newFindings} · unclassified ${report.summary.unclassified} · contract-expansion ${report.summary.contractExpansion} · new-profile ${report.summary.newProfile}`,
    );
  }
  const codes = Object.keys(report.summary.byCode);
  if (codes.length === 0) {
    lines.push("diagnostics: 0");
  } else {
    lines.push(`diagnostics: ${report.summary.diagnosticsTotal} (all listed in the report)`);
    for (const code of codes) {
      lines.push(`  ${code} ${report.summary.byCode[code]} - ${ERROR_CODES[code]?.summary ?? "unknown code"}`);
    }
  }
  lines.push(`report: ${report.reportPath}`);
  return lines.join("\n");
}

/**
 * A guard whose report cannot be written has not delivered its evidence, so that is a
 * failure even when the population itself was clean.
 *
 * @param {string} file
 * @param {object} report
 * @returns {boolean}
 */
export function writeReportFile(file, report) {
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`);
    return true;
  } catch (error) {
    process.stderr.write(
      `export-surface: cannot write the machine report to ${file}: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    return false;
  }
}
