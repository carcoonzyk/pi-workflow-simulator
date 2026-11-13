/**
 * The actionable baseline's ratchet (pi-workflow-simulator#92 fix round 1; ADR #89 section 4).
 *
 * "Only shrink, never grow" needs an upper bound that the change itself cannot mint. Two
 * layers, in this order:
 *
 * 1. **Signed population.** The manifest carries the count and a digest over the frozen
 *    lines. Any difference - a line added, removed, relabelled or re-profiled - is
 *    BASELINE_MUTATED until the manifest is re-signed in the same change, so a brand-new
 *    finding cannot become "existing debt" by writing one JSON line next to the code.
 *    Re-signing on every real cleanup is the cost the ADR accepts: the freeze record moves
 *    with the ledger instead of drifting behind it.
 * 2. **Committed-copy anchor.** The working ledger is also compared with the copy at a
 *    commit that **predates the change** (#97; `anchor.mjs` decides which one). An identity
 *    that exists now but not at the anchor is growth *even if* the manifest was re-signed
 *    in the same change; an identity that disappeared is reported (allowed - that is the
 *    cleanup). An anchor that cannot be resolved or read - no git checkout, a missing ref,
 *    a pre-freeze base, an empty ref - is `BASELINE_ANCHOR_UNAVAILABLE`, not "no delta":
 *    after the initial freeze a clean pass without an upper bound would be a silent
 *    ratchet outage, so the failure is named instead.
 *
 * The digest formula is `identity|classification|profiles|owner` joined by newlines, sorted.
 * Reason text is deliberately excluded: rewording a reason is not a ledger change, while
 * adding, removing, reclassifying or re-profiling a line is.
 */
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, relative } from "node:path";

import { diagnostic } from "./errors.mjs";

/** Canonical line for one actionable record. Field order is the digest contract. */
function canonicalBaselineLine(record) {
  const profiles = [...(record.profiles ?? [])].sort().join("+");
  return `${record.identity}|${record.classification}|${profiles}|${record.owner}`;
}

/**
 * @param {readonly object[]} records
 * @returns {{ count: number, digest: string }}
 */
export function populationOf(records) {
  const lines = records.map((record) => canonicalBaselineLine(record)).sort();
  return {
    count: lines.length,
    digest: createHash("sha256").update(lines.join("\n"), "utf8").digest("hex"),
  };
}

/**
 * @param {string[]} argv
 * @param {string} cwd
 * @returns {{ ok: true, stdout: string } | { ok: false, reason: string }}
 */
function git(argv, cwd) {
  // Fixed locale: a failure reason is copied into the machine report, so it must not
  // depend on the operator's `LANG`.
  const result = spawnSync("git", ["-C", cwd, ...argv], { encoding: "utf8", env: { ...process.env, LC_ALL: "C" } });
  if (result.error !== undefined) return { ok: false, reason: result.error.code ?? result.error.message };
  if (result.status !== 0) return { ok: false, reason: (result.stderr ?? "").trim().split("\n")[0] || `git exited ${String(result.status)}` };
  return { ok: true, stdout: result.stdout ?? "" };
}

/** No signed re-freeze: every addition is unreviewed, which is the pre-#98 behaviour. */
const INERT_REVIEW = Object.freeze({ present: false, ok: true, baseRef: null, additions: new Set(), removals: new Set(), migrations: [], diagnostics: [] });

/**
 * Read the reviewed census re-freeze (pi-workflow-simulator#98, ADR #89 section 5).
 *
 * It is read here, and not in a new pipeline stage, because the entry already hands the
 * anchor object straight to {@link compareBaseline}: enriching that object keeps the
 * decision and its input in one place instead of adding a second, skippable reader.
 *
 * Three bindings make the signature a review record rather than a whitelist:
 *
 * 1. every evidence file must still hash to the digest the manifest signed;
 * 2. the manifest's reviewed additions/removals/migrations must equal the evidence's own
 *    copy in both directions, so editing one record without the other is a named refusal;
 * 3. an inconsistent signature grants nothing - the allowance is applied only when the
 *    whole record verifies, so a broken signature cannot quietly widen the baseline.
 *
 * @param {{ root: string, registryDir: string }} options
 * @returns {{ present: boolean, ok: boolean, additions: Set<string>, removals: Set<string>, migrations: object[], diagnostics: object[] }}
 */
function loadReviewedCensusChange({ root, registryDir }) {
  const manifestFile = "manifest.json";
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(join(registryDir, manifestFile), "utf8"));
  } catch (error) {
    return {
      ...INERT_REVIEW,
      present: true,
      ok: false,
      diagnostics: [
        diagnostic("CENSUS_CHANGE_EVIDENCE_CHANGED", `the ledger manifest could not be re-read to verify the reviewed census change`, {
          file: `${registryDir}/${manifestFile}`,
          reason: error instanceof Error ? error.message : String(error),
        }),
      ],
    };
  }
  const change = manifest?.censusChange;
  if (change === undefined) return { ...INERT_REVIEW };

  /** @type {object[]} */
  const diagnostics = [];
  const additions = new Set(change.reviewedAdditions ?? []);
  const removals = new Set(change.reviewedRemovals ?? []);
  const migrations = change.migrations ?? [];

  /** @type {Set<string>} */
  const evidenceAdditions = new Set();
  /** @type {Set<string>} */
  const evidenceRemovals = new Set();
  /** @type {Map<string, object>} */
  const evidenceMigrations = new Map();
  for (const item of change.evidence ?? []) {
    const path = String(item.path);
    let text;
    try {
      text = readFileSync(join(root, path), "utf8");
    } catch (error) {
      diagnostics.push(
        diagnostic("CENSUS_CHANGE_EVIDENCE_CHANGED", `reviewed census change evidence is unreadable: ${path}`, {
          file: path,
          reason: error instanceof Error ? error.message : String(error),
        }),
      );
      continue;
    }
    const actual = createHash("sha256").update(text, "utf8").digest("hex");
    if (actual !== item.sha256) {
      diagnostics.push(
        diagnostic("CENSUS_CHANGE_EVIDENCE_CHANGED", `reviewed census change evidence changed since it was signed: ${path}`, {
          file: path,
          signed: item.sha256,
          actual,
        }),
      );
      continue;
    }
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      diagnostics.push(
        diagnostic("CENSUS_CHANGE_EVIDENCE_CHANGED", `reviewed census change evidence is not JSON: ${path}`, {
          file: path,
          reason: error instanceof Error ? error.message : String(error),
        }),
      );
      continue;
    }
    const added = parsed?.rawDiff?.added;
    const removed = parsed?.rawDiff?.removed;
    if (!Array.isArray(added) || !Array.isArray(removed)) {
      diagnostics.push(
        diagnostic("CENSUS_CHANGE_INCONSISTENT", `reviewed census change evidence has no rawDiff.added/removed: ${path}`, { file: path }),
      );
      continue;
    }
    for (const identity of added) evidenceAdditions.add(identity);
    for (const identity of removed) evidenceRemovals.add(identity);
    for (const migration of parsed?.registryDiff?.migrations ?? []) evidenceMigrations.set(migration.identity, migration);
  }

  // Two-way agreement between the signature and the evidence it is bound to.
  for (const identity of additions) {
    if (!evidenceAdditions.has(identity)) {
      diagnostics.push(
        diagnostic("CENSUS_CHANGE_INCONSISTENT", "a reviewed addition is not in the evidence it is signed against", {
          identity,
          where: "manifest.censusChange.reviewedAdditions",
        }),
      );
    }
  }
  for (const identity of evidenceAdditions) {
    if (!additions.has(identity)) {
      diagnostics.push(
        diagnostic("CENSUS_CHANGE_INCONSISTENT", "the evidence names an addition the signature does not", {
          identity,
          where: "manifest.censusChange.evidence",
        }),
      );
    }
  }
  for (const identity of removals) {
    if (!evidenceRemovals.has(identity)) {
      diagnostics.push(
        diagnostic("CENSUS_CHANGE_INCONSISTENT", "a reviewed removal is not in the evidence it is signed against", {
          identity,
          where: "manifest.censusChange.reviewedRemovals",
        }),
      );
    }
  }
  for (const identity of evidenceRemovals) {
    if (!removals.has(identity)) {
      diagnostics.push(
        diagnostic("CENSUS_CHANGE_INCONSISTENT", "the evidence names a removal the signature does not", {
          identity,
          where: "manifest.censusChange.evidence",
        }),
      );
    }
  }
  const profilesKey = (value) => [...(value ?? [])].sort().join("+");
  for (const migration of migrations) {
    const recorded = evidenceMigrations.get(migration.identity);
    if (recorded === undefined || profilesKey(recorded.from) !== profilesKey(migration.from) || profilesKey(recorded.to) !== profilesKey(migration.to)) {
      diagnostics.push(
        diagnostic("CENSUS_CHANGE_INCONSISTENT", "a signed profile migration disagrees with the evidence", {
          identity: migration.identity,
          where: "manifest.censusChange.migrations",
        }),
      );
    }
  }
  for (const identity of evidenceMigrations.keys()) {
    if (!migrations.some((migration) => migration.identity === identity)) {
      diagnostics.push(
        diagnostic("CENSUS_CHANGE_INCONSISTENT", "the evidence names a profile migration the signature does not", {
          identity,
          where: "manifest.censusChange.evidence",
        }),
      );
    }
  }
  return { present: true, ok: diagnostics.length === 0, baseRef: change.baseRef, additions, removals, migrations, diagnostics };
}

/**
 * Read the actionable identities of the ledger as committed at the resolved anchor.
 *
 * @param {{ root: string, registryDir: string, anchor: { status: string, ref: string, resolvedBy: string, reason?: string }, shards: readonly string[] }} options
 * @returns {{ status: "ok" | "bootstrap" | "unavailable", ref: string, resolvedBy: string, identities: string[], reason?: string }}
 */
export function readCommittedBaseline(options) {
  const { root, registryDir, anchor, shards } = options;
  const resolvedBy = anchor.resolvedBy ?? "unknown";
  const unavailable = (reason) => ({ status: "unavailable", ref: anchor.ref, resolvedBy, identities: [], reason });
  if (anchor.status !== "resolved") return unavailable(anchor.reason ?? "the baseline anchor could not be resolved");
  const ref = anchor.ref;

  const inside = git(["rev-parse", "--is-inside-work-tree"], root);
  if (inside.ok === false || inside.stdout.trim() !== "true") return unavailable(inside.ok === false ? inside.reason : "not a git checkout");

  const registryRel = relative(root, registryDir).split("\\").join("/");
  if (registryRel.length === 0 || registryRel.startsWith("..")) return unavailable("the ledger is outside the repository root");

  // Nothing is frozen at the anchor until the registry itself exists there. That is not a
  // clean pass: the report says `bootstrap`, so a reader can tell "not compared" from
  // "compared and equal".
  const manifestAtRef = git(["show", `${ref}:${registryRel}/manifest.json`], root);
  if (manifestAtRef.ok === false) {
    return { status: "bootstrap", ref, resolvedBy, identities: [], reason: `no ledger at ${ref}: ${manifestAtRef.reason}` };
  }

  /** @type {Set<string>} */
  const identities = new Set();
  for (const shard of shards) {
    const file = git(["show", `${ref}:${registryRel}/${shard}`], root);
    // A shard the manifest declares now but that is absent at the anchor is new: every
    // identity in it is growth, which the caller derives by comparing sets.
    if (file.ok === false) continue;
    for (const line of file.stdout.split("\n")) {
      if (line.trim().length === 0) continue;
      try {
        const record = JSON.parse(line);
        if (typeof record.identity === "string") identities.add(record.identity);
      } catch {
        return unavailable(`the ledger at ${ref} is not readable JSON lines (${shard})`);
      }
    }
  }
  return { status: "ok", ref, resolvedBy, identities: [...identities].sort(), reviewed: loadReviewedCensusChange({ root, registryDir }) };
}

/**
 * Compare the frozen signature and the committed copy with the ledger that is on disk.
 *
 * @param {{
 *   signed: { count: number, digest: string } | null,
 *   actual: { count: number, digest: string },
 *   records: readonly object[],
 *   anchor: { status: string, ref: string, resolvedBy?: string, identities: readonly string[], reason?: string },
 * }} input
 * @returns {{ diagnostics: object[], added: string[], removed: string[] }}
 */
export function compareBaseline(input) {
  /** @type {object[]} */
  const diagnostics = [];
  if (input.signed !== null) {
    const samePopulation = input.signed.count === input.actual.count && input.signed.digest === input.actual.digest;
    if (!samePopulation) {
      diagnostics.push(
        diagnostic("BASELINE_MUTATED", "the actionable baseline no longer matches the population signed in the manifest", {
          declared: input.signed,
          actual: input.actual,
          hint: "additions and deletions both need manifest.baselinePopulation re-signed in the same change; new debt is never legal",
        }),
      );
    }
  }

  // The upper bound must come from a commit that predates the change. A missing anchor, a
  // ref that does not resolve, a pre-freeze base or an unreadable ledger at the anchor is a
  // named failure - never "no delta": falling back to HEAD would compare the change with
  // itself, which is exactly the hole #97 closes. The delta stays empty so the report keeps
  // the original status/ref/reason for diagnosis instead of inventing additions.
  if (input.anchor.status !== "ok") {
    diagnostics.push(
      diagnostic("BASELINE_ANCHOR_UNAVAILABLE", "the actionable baseline has no usable commit to be anchored to", {
        status: input.anchor.status,
        ref: input.anchor.ref,
        resolvedBy: input.anchor.resolvedBy ?? "unknown",
        ...(input.anchor.reason === undefined ? {} : { reason: input.anchor.reason }),
        hint: "the ratchet needs the commit this change is based on: run from a checkout that contains it, or pass --baseline-ref / PWS_EXPORT_BASELINE_REF; HEAD is never used as a fallback",
      }),
    );
    return { diagnostics, added: [], removed: [] };
  }

  const reviewed = input.anchor.reviewed ?? INERT_REVIEW;
  diagnostics.push(...reviewed.diagnostics);
  // Fail closed: a signature that does not verify (digest drift, signature/evidence
  // disagreement, unknown keys) grants nothing at all, so it can never widen the baseline.
  const allowedAdditions = reviewed.ok === true ? reviewed.additions : new Set();
  const allowedRemovals = reviewed.ok === true ? reviewed.removals : new Set();

  const current = new Set(input.records.map((record) => record.identity));
  const previous = new Set(input.anchor.identities);
  const added = [...current].filter((identity) => !previous.has(identity)).sort();
  const removed = [...previous].filter((identity) => !current.has(identity)).sort();
  for (const identity of added) {
    // A reviewed census re-freeze is the one case where growth is expected: the *input*
    // moved, so identities the old input could not see became visible. The signature names
    // them one by one; anything it does not name is still mutation.
    if (allowedAdditions.has(identity)) continue;
    diagnostics.push(
      diagnostic("BASELINE_MUTATED", "identity was added to the actionable baseline since the committed copy", {
        identity,
        ref: input.anchor.ref,
        hint: "a new finding is fixed or audited, never frozen as debt; only a reviewed re-sign or a signed census re-freeze may change the ledger",
      }),
    );
  }
  // The signature describes the delta of its own change. When this run is anchored at the
  // commit the signature names, the delta must match it exactly, so a name that was never a
  // real delta (a ghost, or a removal that did not happen) is refused. Later commits treat
  // the signature as a historical review record: by then its identities are either frozen
  // debt or already cleaned, so its allowance has nothing left to suppress and it cannot
  // pre-authorise anything new - the anchor still names every unseen addition.
  if (reviewed.present && reviewed.baseRef === input.anchor.ref) {
    const addedSet = new Set(added);
    const removedSet = new Set(removed);
    for (const identity of allowedAdditions) {
      if (addedSet.has(identity)) continue;
      diagnostics.push(
        diagnostic("CENSUS_CHANGE_INCONSISTENT", "the reviewed census change signs an addition that is not a growth since its own base commit", {
          identity,
          ref: input.anchor.ref,
        }),
      );
    }
    for (const identity of allowedRemovals) {
      if (removedSet.has(identity)) continue;
      diagnostics.push(
        diagnostic("CENSUS_CHANGE_INCONSISTENT", "the reviewed census change signs a removal that did not happen since its own base commit", {
          identity,
          ref: input.anchor.ref,
        }),
      );
    }
  }
  // A signed profile migration must be the profile set the frozen record actually carries.
  const recordProfiles = new Map(input.records.map((record) => [record.identity, [...(record.profiles ?? [])].sort().join("+")]));
  for (const migration of reviewed.migrations) {
    const observed = recordProfiles.get(migration.identity);
    if (observed === undefined) continue;
    if (observed !== [...(migration.to ?? [])].sort().join("+")) {
      diagnostics.push(
        diagnostic("CENSUS_CHANGE_INCONSISTENT", "a signed profile migration disagrees with the frozen record", {
          identity: migration.identity,
          declared: [...(migration.to ?? [])].sort(),
          observed,
        }),
      );
    }
  }
  return { diagnostics, added, removed };
}
