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
      // #100: the measurement state is evidence, not decoration. A reader must be able to
      // tell "the canonical clean build ran in this tree" from "the caller's dist happened
      // to be there" from "nothing was prepared" (replay), because those three states
      // produced different populations before this ticket.
      build: input.build ?? { status: "unavailable", prepared: false, mode: null },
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
        // #101: the production cascade is its own frozen population, counted apart from
        // legal and actionable so neither number can absorb it.
        productionCascade: input.registry.productionCascade?.entries?.length ?? 0,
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
    // #101: the derivation is evidence, so the derived consumer set of every enrolled
    // identity ships with the report instead of living only in the ledger.
    productionCascade: input.productionCascade ?? { ok: true, enrolled: 0, candidates: 0, unusedFiles: null, records: [] },
    diff: input.diff,
    // Exception evidence (#99): the executed argv, the real child exit status and the
    // derived-vs-registered consumer accounting. A reader can audit an exception from the
    // report alone instead of trusting that "some probe ran".
    probes: {
      ok: input.probes?.ok ?? true,
      total: input.probes?.results?.length ?? 0,
      passed: (input.probes?.results ?? []).filter((item) => item.status === "passed").length,
      results: input.probes?.results ?? [],
    },
    // Executed policy (#102). #99 declared this as a gap with a `deferredTo: "S5"` pointer;
    // #96 was documentation-only, so the pointer dangled at a closed ticket. The policy now
    // runs, and the report states *how* each legal side derives its declared profile set:
    // every public-contract entry carries its own reviewed profiles, and the vendor class
    // carries one declaration per modulePrefix because parity is derived by prefix rather
    // than hand-listed per identity.
    policies: {
      legalProfileCheck: {
        enforced: true,
        code: "NEW_PROFILE",
        checkedCategories: ["public-contract", "vendor-parity"],
        derivation: {
          "public-contract": "public-contract.json#entries[].profiles - one reviewed profile set per audited identity",
          "vendor-parity":
            "manifest.json#vendorParity[].profiles - one reviewed profile set per derived modulePrefix, so the parity identities are bound by one rule instead of one entry each",
        },
        reason:
          "legal is about publication/parity evidence, not about which scan profiles a review covered; a legal identity reported in a profile its ledger record does not declare is NEW_PROFILE and is not counted as legal",
      },
    },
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
    `ledger: ${report.registry.ok ? "ok" : "invalid"} · contract ${report.registry.counts.publicContract} · exceptions ${report.registry.counts.exceptions} · cascade ${report.registry.counts.productionCascade} · baseline ${report.registry.counts.baseline} · reanchors ${report.registry.counts.reanchors}`,
  );
  const build = report.census.build;
  lines.push(
    `build: ${
      build.prepared === true
        ? `${String(build.mode)} prepared (${(build.requiredOutputs ?? []).join(", ")})`
        : `${build.status}${build.mode === null ? "" : ` (${String(build.mode)})`}`
    }`,
  );
  lines.push(`fingerprint: ${report.fingerprint.ok ? "ok" : "mismatched"}`);
  if ((report.probes?.total ?? 0) > 0) {
    // Two independent facts: did the probe run as declared, and is the consumer set exact?
    const exact = (report.probes.results ?? []).every((item) => item.consumers?.ok !== false);
    lines.push(`probes: ${report.probes.passed}/${report.probes.total} passed · ${exact ? "consumer sets exact" : "consumer sets differ"}`);
  }
  if ((report.productionCascade?.enrolled ?? 0) > 0 || (report.productionCascade?.candidates ?? 0) > 0) {
    lines.push(
      `production cascade: ${report.productionCascade.enrolled} enrolled · ${report.productionCascade.candidates} unenrolled candidate(s) · consumers derived from the tree`,
    );
  }
  if (report.diff.status !== "applied") lines.push(`diff: skipped (${report.diff.reason})`);
  else {
    lines.push(
      `findings: actionable ${report.summary.actionable} · legal ${report.summary.legal} · cascade ${report.summary.cascade} · new ${report.summary.newFindings} · unclassified ${report.summary.unclassified} · contract-expansion ${report.summary.contractExpansion} · new-profile ${report.summary.newProfile}`,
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
