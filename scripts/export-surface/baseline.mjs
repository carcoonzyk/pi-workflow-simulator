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
 * 2. **Committed-copy anchor.** When the repository is a git checkout the working ledger is
 *    also compared with the copy at `ref` (default HEAD). An identity that exists now but
 *    not at the anchor is growth *even if* the manifest was re-signed in the same change;
 *    an identity that disappeared is reported (allowed - that is the cleanup). Outside a
 *    checkout (fixture sandboxes, `git archive` copies) the anchor degrades to
 *    `unavailable`, the signed population still applies, and the degradation is stated in
 *    the report instead of being silently treated as clean.
 *
 * The digest formula is `identity|classification|profiles|owner` joined by newlines, sorted.
 * Reason text is deliberately excluded: rewording a reason is not a ledger change, while
 * adding, removing, reclassifying or re-profiling a line is.
 */
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { relative } from "node:path";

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
  const result = spawnSync("git", ["-C", cwd, ...argv], { encoding: "utf8" });
  if (result.error !== undefined) return { ok: false, reason: result.error.code ?? result.error.message };
  if (result.status !== 0) return { ok: false, reason: (result.stderr ?? "").trim().split("\n")[0] || `git exited ${String(result.status)}` };
  return { ok: true, stdout: result.stdout ?? "" };
}

/**
 * Read the actionable identities of the ledger as committed at `ref`.
 *
 * @param {{ root: string, registryDir: string, ref: string, shards: readonly string[] }} options
 * @returns {{ status: "ok" | "bootstrap" | "unavailable", ref: string, identities: string[], reason?: string }}
 */
export function readCommittedBaseline(options) {
  const { root, registryDir, ref, shards } = options;
  const unavailable = (reason) => ({ status: "unavailable", ref, identities: [], reason });
  if (ref.length === 0) return unavailable("no ref to compare against");

  const inside = git(["rev-parse", "--is-inside-work-tree"], root);
  if (inside.ok === false || inside.stdout.trim() !== "true") return unavailable(inside.ok === false ? inside.reason : "not a git checkout");

  const registryRel = relative(root, registryDir).split("\\").join("/");
  if (registryRel.length === 0 || registryRel.startsWith("..")) return unavailable("the ledger is outside the repository root");

  // Nothing is frozen at the anchor until the registry itself exists there. That is not a
  // clean pass: the report says `bootstrap`, so a reader can tell "not compared" from
  // "compared and equal".
  const manifestAtRef = git(["show", `${ref}:${registryRel}/manifest.json`], root);
  if (manifestAtRef.ok === false) return { status: "bootstrap", ref, identities: [], reason: manifestAtRef.reason };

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
  return { status: "ok", ref, identities: [...identities].sort() };
}

/**
 * Compare the frozen signature and the committed copy with the ledger that is on disk.
 *
 * @param {{
 *   signed: { count: number, digest: string } | null,
 *   actual: { count: number, digest: string },
 *   records: readonly object[],
 *   anchor: { status: string, ref: string, identities: readonly string[] },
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

  // "Not compared" must never look like "everything was added": when the anchor is
  // unavailable or bootstrap the delta is reported as empty and only the signed
  // population decides, so a fixture sandbox cannot invent 575 additions.
  if (input.anchor.status !== "ok") return { diagnostics, added: [], removed: [] };

  const current = new Set(input.records.map((record) => record.identity));
  const previous = new Set(input.anchor.identities);
  const added = [...current].filter((identity) => !previous.has(identity)).sort();
  const removed = [...previous].filter((identity) => !current.has(identity)).sort();
  for (const identity of added) {
    diagnostics.push(
      diagnostic("BASELINE_MUTATED", "identity was added to the actionable baseline since the committed copy", {
        identity,
        ref: input.anchor.ref,
        hint: "a new finding is fixed or audited, never frozen as debt; only a reviewed re-sign may change the ledger",
      }),
    );
  }
  return { diagnostics, added, removed };
}
