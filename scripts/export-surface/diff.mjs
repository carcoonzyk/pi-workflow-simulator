/**
 * The ratchet diff (pi-workflow-simulator#91; mechanism ADR #89 section 4).
 *
 * The ledger may only shrink. Four mechanisms make that true:
 *
 * - an identity the census reports but the ledger never declared is NEW_FINDING;
 * - a declared identity that gained a scan profile is NEW_PROFILE, so a default-only
 *   debt cannot spread into production unnoticed;
 * - a declared identity that stopped being reported is STALE_BASELINE, so the debt
 *   cannot be "closed" by deleting the ledger line while the finding remains;
 * - a line the ledger marks unclassified is UNCLASSIFIED_FINDING, so "actionable = 0"
 *   can never be reached by relabelling.
 */
import { diagnostic } from "./errors.mjs";

/**
 * @param {object} finding
 * @param {readonly string[]} declared
 * @returns {string[]}
 */
function profilesBeyond(finding, declared) {
  return finding.profiles.filter((profile) => !declared.includes(profile));
}

/**
 * The diff iterates the classification, not the raw finding list: every finding already
 * carries exactly one category by construction, so there is no "unclassified because
 * nobody looked" case that could be mistaken for a new finding.
 *
 * @param {{
 *   assignments: Map<string, { category: string, finding: object, record?: object }>,
 *   baseline: readonly object[],
 *   exceptions: readonly object[],
 *   reanchorInvolved: Set<string>,
 * }} input
 * @returns {{ diagnostics: object[], counts: Record<string, number> }}
 */
export function diffFindings(input) {
  /** @type {object[]} */
  const diagnostics = [];
  const matchedBaseline = new Set();
  const matchedExceptions = new Set();
  /** @type {Record<string, number>} */
  const counts = { legal: 0, actionable: 0, unclassified: 0, newFindings: 0, contractExpansion: 0, newProfile: 0, cascade: 0, cascadeExpansion: 0 };

  const ordered = [...input.assignments.values()].sort((left, right) =>
    left.finding.identity === right.finding.identity ? 0 : left.finding.identity < right.finding.identity ? -1 : 1,
  );
  for (const assignment of ordered) {
    const finding = assignment.finding;
    const category = assignment.category;
    const record = assignment.record;
    if (category === "public-contract" || category === "vendor-parity") {
      // #102: legal categories are profile-checked too. Their evidence is the publication
      // chain / vendor parity, but the *set of profiles* a review covered is a separate claim:
      // a contract entry reviewed in `production` only must not legalise the same identity in
      // `default`. The declared side is one reviewed profile set per contract identity and one
      // per vendor `modulePrefix` (a derived class, so 55 identities are bound by one rule, not
      // 55 hand-written entries). `policies.legalProfileCheck` states that this runs.
      const declared = record?.profiles ?? [];
      const beyond = profilesBeyond(finding, declared);
      if (beyond.length > 0) {
        counts.newProfile += 1;
        diagnostics.push(
          diagnostic("NEW_PROFILE", `${category} identity was reported in a profile the ledger does not cover`, {
            identity: finding.identity,
            profiles: beyond,
            declared,
            classification: category,
          }),
        );
        continue;
      }
      counts.legal += 1;
      continue;
    }
    if (category === "exception" || category === "actionable" || category === "unclassified") {
      if (category === "exception") matchedExceptions.add(finding.identity);
      else matchedBaseline.add(finding.identity);
      const declared = record?.profiles ?? [];
      const beyond = profilesBeyond(finding, declared);
      if (beyond.length > 0) {
        counts.newProfile += 1;
        diagnostics.push(
          diagnostic("NEW_PROFILE", `${category} identity was reported in a profile the ledger does not cover`, {
            identity: finding.identity,
            profiles: beyond,
            declared,
            classification: category,
          }),
        );
        continue;
      }
      if (category === "unclassified") {
        counts.unclassified += 1;
        diagnostics.push(
          diagnostic("UNCLASSIFIED_FINDING", "ledger record has no legal classification", {
            identity: finding.identity,
            profiles: finding.profiles,
            classification: "unclassified",
            owner: record?.owner,
            where: record?.where,
          }),
        );
        continue;
      }
      if (category === "actionable") counts.actionable += 1;
      else counts.legal += 1;
      continue;
    }
    if (category === "cascade") {
      // #101: the derivation already refused every record that lost its consumer set, and
      // the record is not legal either - it is counted apart so "actionable = 0" is not
      // reached by relabelling (#87 Q3 "no fake convergence").
      counts.cascade += 1;
      continue;
    }
    if (category === "cascade-expansion") {
      counts.cascadeExpansion += 1;
      diagnostics.push(
        diagnostic("PRODUCTION_CASCADE_EXPANSION", "export's only consumers are modules the production census calls unused, and it is not enrolled", {
          identity: finding.identity,
          module: finding.module,
          symbol: finding.symbol,
          profiles: finding.profiles,
          classification: "cascade-expansion",
          hint: "either delete the dead export, or audit it into manifest.productionCascade with its derived consumer set",
        }),
      );
      continue;
    }
    if (category === "contract-expansion") {
      counts.contractExpansion += 1;
      diagnostics.push(
        diagnostic("CONTRACT_SURFACE_EXPANSION", "export on the published contract surface is not audited in the ledger", {
          identity: finding.identity,
          module: finding.module,
          symbol: finding.symbol,
          profiles: finding.profiles,
          hint: "add contract evidence to public-contract.json; sitting in the barrel is not evidence",
        }),
      );
      continue;
    }
    counts.newFindings += 1;
    diagnostics.push(
      diagnostic("NEW_FINDING", "identity is not declared anywhere in the ledger", {
        identity: finding.identity,
        module: finding.module,
        symbol: finding.symbol,
        profiles: finding.profiles,
      }),
    );
  }

  for (const record of input.baseline) {
    if (matchedBaseline.has(record.identity)) continue;
    if (input.reanchorInvolved.has(record.identity)) continue;
    diagnostics.push(
      diagnostic("STALE_BASELINE", "actionable baseline entry no longer matches any finding", {
        identity: record.identity,
        profiles: record.profiles,
        where: record.where,
        hint: "delete the line in the same change that removes the finding",
      }),
    );
  }
  for (const entry of input.exceptions) {
    if (matchedExceptions.has(entry.identity)) continue;
    diagnostics.push(
      diagnostic("STALE_EXCEPTION", "exception no longer matches any finding", {
        identity: entry.identity,
        profiles: entry.profiles,
        hint: "exceptions are not permanent whitelists; re-review or delete",
      }),
    );
  }
  return { diagnostics, counts };
}
