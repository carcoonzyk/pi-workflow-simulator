/**
 * Reanchor validation and application
 * (pi-workflow-simulator#91; mechanism ADR #89 section 4).
 *
 * A rename or a file move must not be a free pass, so it is not automatic: the ledger
 * must state the move, and the claim must be one-to-one, normalised, kind-preserving,
 * old-absent, new-present and profile-narrowing. A rejected claim leaves the baseline
 * untouched and is reported by its own precise code, so the population cannot be
 * laundered by renaming a module.
 */
import { diagnostic } from "./errors.mjs";
import { parseIdentity } from "./identity.mjs";

/**
 * @param {{
 *   reanchors: readonly object[],
 *   baseline: readonly object[],
 *   findings: readonly object[],
 * }} input
 * @returns {{ records: object[], diagnostics: object[], involved: Set<string> }}
 */
export function applyReanchors(input) {
  /** @type {object[]} */
  const diagnostics = [];
  /** @type {Set<string>} */
  const involved = new Set();
  const baselineIndex = new Map(input.baseline.map((record) => [record.identity, record]));
  const findingIndex = new Map(input.findings.map((finding) => [finding.identity, finding]));
  const byFrom = new Map();
  const byTo = new Map();

  for (const reanchor of input.reanchors) {
    involved.add(reanchor.from);
    involved.add(reanchor.to);
  }

  // One-to-one: a repeated source is one-to-many, a repeated target is many-to-one.
  for (const reanchor of input.reanchors) {
    if (byFrom.has(reanchor.from)) {
      diagnostics.push(
        diagnostic("REANCHOR_INVALID", "one identity is reanchored to more than one target", {
          identity: reanchor.from,
          first: byFrom.get(reanchor.from).to,
          second: reanchor.to,
          where: reanchor.where,
        }),
      );
      continue;
    }
    byFrom.set(reanchor.from, reanchor);
    if (byTo.has(reanchor.to)) {
      diagnostics.push(
        diagnostic("REANCHOR_INVALID", "more than one identity is reanchored to the same target", {
          identity: reanchor.to,
          first: byTo.get(reanchor.to).from,
          second: reanchor.from,
          where: reanchor.where,
        }),
      );
      continue;
    }
    byTo.set(reanchor.to, reanchor);
  }

  // Chains and cycles: A->B plus B->C must be written as A->C before it is applied.
  for (const reanchor of input.reanchors) {
    if (byFrom.has(reanchor.to)) {
      diagnostics.push(
        diagnostic("REANCHOR_INVALID", "reanchor chain is not normalised (a target is itself a source)", {
          identity: reanchor.to,
          from: reanchor.from,
          chainTarget: byFrom.get(reanchor.to).to,
          where: reanchor.where,
        }),
      );
    }
    const seen = new Set([reanchor.from]);
    let cursor = reanchor.to;
    while (byFrom.has(cursor)) {
      if (seen.has(cursor)) {
        diagnostics.push(
          diagnostic("REANCHOR_INVALID", "reanchor cycle", { identity: reanchor.from, cycleAt: cursor, where: reanchor.where }),
        );
        break;
      }
      seen.add(cursor);
      cursor = byFrom.get(cursor).to;
    }
  }

  /** @type {Map<string, object>} */
  const migrated = new Map();
  for (const reanchor of input.reanchors) {
    const record = baselineIndex.get(reanchor.from);
    if (record === undefined) {
      diagnostics.push(
        diagnostic("REANCHOR_UNKNOWN_SOURCE", "reanchor source is not an actionable baseline identity", {
          identity: reanchor.from,
          where: reanchor.where,
        }),
      );
      continue;
    }
    if (baselineIndex.has(reanchor.to)) {
      diagnostics.push(
        diagnostic("REANCHOR_INVALID", "reanchor target is already an actionable baseline identity", {
          identity: reanchor.to,
          from: reanchor.from,
          where: reanchor.where,
        }),
      );
      continue;
    }
    const fromKind = parseIdentity(reanchor.from).kind;
    const toKind = parseIdentity(reanchor.to).kind;
    if (fromKind !== toKind) {
      diagnostics.push(
        diagnostic("REANCHOR_INVALID", "reanchor may not change the issue kind (classification must not change)", {
          identity: reanchor.from,
          from: reanchor.from,
          to: reanchor.to,
          fromKind,
          toKind,
          where: reanchor.where,
        }),
      );
      continue;
    }
    if (findingIndex.has(reanchor.from)) {
      diagnostics.push(
        diagnostic("REANCHOR_OLD_PRESENT", "reanchor claims a move while the old identity is still reported", {
          identity: reanchor.from,
          to: reanchor.to,
          where: reanchor.where,
        }),
      );
      continue;
    }
    const target = findingIndex.get(reanchor.to);
    if (target === undefined) {
      diagnostics.push(
        diagnostic("REANCHOR_NEW_ABSENT", "reanchor claims a move while the new identity is not reported", {
          identity: reanchor.to,
          from: reanchor.from,
          where: reanchor.where,
        }),
      );
      continue;
    }
    const beyond = target.profiles.filter((profile) => !record.profiles.includes(profile));
    if (beyond.length > 0) {
      diagnostics.push(
        diagnostic("REANCHOR_PROFILE_EXPANSION", "reanchor would widen the reviewed scan profile", {
          identity: reanchor.to,
          from: reanchor.from,
          profiles: beyond,
          declared: record.profiles,
          where: reanchor.where,
        }),
      );
      continue;
    }
    const targetParts = parseIdentity(reanchor.to);
    migrated.set(reanchor.to, {
      ...record,
      identity: reanchor.to,
      kind: targetParts.kind,
      module: targetParts.module,
      symbol: targetParts.symbol,
      where: `${record.where} (reanchored from ${reanchor.from})`,
      reanchoredFrom: reanchor.from,
    });
  }

  const records = input.baseline.filter((record) => !isMoved(record, byFrom, migrated));
  records.push(...migrated.values());
  records.sort((left, right) => (left.identity === right.identity ? 0 : left.identity < right.identity ? -1 : 1));
  return { records, diagnostics, involved };
}

/**
 * A source record is dropped only when its own reanchor actually applied.
 *
 * @param {object} record
 * @param {Map<string, object>} byFrom
 * @param {Map<string, object>} migrated
 */
function isMoved(record, byFrom, migrated) {
  const claim = byFrom.get(record.identity);
  if (claim === undefined) return false;
  return migrated.has(claim.to);
}
