import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { REPO_ROOT, sha256 } from "../fixtures/export-surface/harness.ts";

/**
 * Live re-freeze evidence guard (pi-workflow-simulator#100 Q2/Q4).
 *
 * A reviewed census re-freeze is only worth its signature if the bytes it is bound to can
 * be recomputed. Split out from export-surface-census-change.test.ts (which drives the
 * *mechanism* with authored fixtures) because this one reads the committed ledger as data:
 * four raw knip reports -> identity sets -> the diff the signature names.
 *
 * `npm run gate` executes it, so a hand-edited "review record" that no longer describes the
 * raw reports is red before a reviewer has to notice.
 */

/**
 * The live ledger's own re-freeze is data, so it can be recomputed: four raw knip reports ->
 * identity sets -> the diff the signature names. This is the guard against a hand-edited
 * "review record" that no longer describes the bytes it is bound to (#100 Q2/Q4).
 */
test("the live re-freeze evidence still describes the four raw reports it is signed against", () => {
  const registry = join(REPO_ROOT, "config", "export-surface");
  const manifest = JSON.parse(readFileSync(join(registry, "manifest.json"), "utf8")) as {
    censusChange: {
      reviewedAdditions: readonly string[];
      reviewedRemovals: readonly string[];
      migrations: readonly unknown[];
      evidence: readonly { path: string; sha256: string }[];
    };
  };
  const change = manifest.censusChange;
  assert.deepEqual(change.migrations, [], "this re-freeze moves no profile; a migration here would need its own evidence");
  for (const item of change.evidence) {
    assert.equal(sha256(readFileSync(join(REPO_ROOT, item.path), "utf8")), item.sha256, `${item.path}: the signed digest no longer matches the file`);
  }
  const evidence = JSON.parse(readFileSync(join(REPO_ROOT, change.evidence[0]?.path ?? ""), "utf8")) as {
    raw: {
      files: Record<string, Record<string, string>>;
      digests: Record<string, Record<string, string>>;
      populations: Record<string, Record<string, number>>;
    };
    rawDiff: { added: readonly string[]; removed: readonly string[] };
    dispositions: readonly { identity: string }[];
  };

  const sets: Record<string, Set<string>> = {};
  for (const side of ["old", "new"]) {
    for (const profile of ["default", "production"]) {
      const text = readFileSync(join(REPO_ROOT, evidence.raw.files[side]?.[profile] ?? ""), "utf8");
      assert.equal(sha256(text), evidence.raw.digests[side]?.[profile], `${side}/${profile}: the raw report moved under the signed digest`);
      const parsed = JSON.parse(text) as { issues: readonly { file: string; [kind: string]: unknown }[] };
      const identities = new Set<string>();
      for (const issue of parsed.issues) {
        for (const kind of ["exports", "types", "nsExports", "nsTypes"]) {
          for (const symbol of (issue[kind] ?? []) as readonly { name: string }[]) identities.add(`${kind}:${issue.file}#${symbol.name}`);
        }
      }
      assert.equal(identities.size, evidence.raw.populations[side]?.[profile], `${side}/${profile}: the recorded population is not the population of those bytes`);
      sets[`${side}/${profile}`] = identities;
    }
  }
  const union = (side: string) => new Set([...(sets[`${side}/default`] ?? []), ...(sets[`${side}/production`] ?? [])]);
  const oldAll = union("old");
  const newAll = union("new");
  const computedAdded = [...newAll].filter((identity) => !oldAll.has(identity)).sort();
  const computedRemoved = [...oldAll].filter((identity) => !newAll.has(identity)).sort();

  assert.deepEqual([...evidence.rawDiff.added].sort(), computedAdded, "the evidence's additions must be the raw set difference");
  assert.deepEqual([...evidence.rawDiff.removed].sort(), computedRemoved, "the evidence's removals must be the raw set difference");
  assert.deepEqual([...change.reviewedAdditions].sort(), computedAdded, "the signature must name exactly the measured additions");
  assert.deepEqual([...change.reviewedRemovals].sort(), computedRemoved, "the signature must name exactly the measured removals");
  const disposed = new Set(evidence.dispositions.map((item) => item.identity));
  assert.deepEqual([...computedAdded, ...computedRemoved].filter((identity) => !disposed.has(identity)), [], "every reviewed drift identity needs a disposition");
});
