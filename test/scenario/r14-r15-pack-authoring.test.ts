import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { runJsonScenarioCase } from "../../src/scenario/run-json-case.ts";
import type { RanScenarioCase } from "../../src/scenario/run-json-case.ts";
import type { ScenarioRunResult } from "../../src/scenario/index.ts";
import { CATALOG_ROOT, LEGS, ROOT, carrierDocument, failedChecksOf, makeRunRoot, ran, runTsLeg, type MigrationLeg } from "./r14-r15-pack.ts";
import {
  AUTHORING_FIXTURE,
  AUTHORING_FIXTURE_SHA256,
  PINNED_AETHER_SHA256,
  PINNED_LIVINGMEMORY_SHA256,
  authoringBinding,
  carrierProvenance,
  type AuthoringBinding,
} from "./r14-r15-pack-provenance.ts";

/**
 * The authoring-time differential (lane C1b, pi-workflow-simulator#64; evidence
 * decision pi-workflow-simulator#69, resolution comment 9688).
 *
 * `r14-r15-pack-migration.test.ts` proves every leg reproduces its TS leg against
 * the bytes the carrier pins today. For R14 that is *not* the same claim as "the
 * leg still reproduces the incident it was written against": the Aether script moved
 * from 6dd0d016... to 7cde1786... after the legs were authored. #69 therefore asks
 * for a second, historical differential on the recoverable authoring bytes - not
 * instead of the pinned replay, and not by rewriting the published catalog.
 *
 * This file is that differential, and it is deliberately test-only: the frozen bytes
 * live under `test/scenario/fixtures/` so they never enter the package (`files`
 * ships `scenarios/catalog` only), and the JSON side runs a *draft* copy of the
 * published carrier whose only change is the target binding.
 *
 * R15 cannot be replayed at authoring time at all: its `.pi/workflows` script is
 * untracked and no copy survives. #69 point 3 allows the explicit re-anchor there,
 * on the strict condition that the evidence says "pinned replay" and never "authoring
 * bytes equivalent". The last two tests hold that line as data.
 */

const sha256 = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex");

/** Every leg whose authoring bytes still exist and can be replayed. */
function replayable(leg: MigrationLeg): boolean {
  return authoringBinding(leg).authoringBytesAvailable;
}

/** The four axes the differential compares, as one comparable snapshot per side. */
function snapshot(run: { execution: { outcome: string }; calls: readonly { key: string; occurrence: number; params: unknown }[]; verdict: string; checks: readonly { name: string; status: string }[] }) {
  return {
    outcome: run.execution.outcome,
    calls: JSON.parse(JSON.stringify(run.calls.map((call) => ({ key: call.key, occurrence: call.occurrence, params: call.params })))),
    verdict: run.verdict,
    failedChecks: failedChecksOf(run),
  };
}

/**
 * A package root whose draft profile can hold a rewritten carrier.
 *
 * The catalog is copied so every package-relative pointer inside the carried document
 * (targets, teeth receipts) still resolves exactly as it does in the real package;
 * the draft itself is the published bytes with one field replaced.
 */
function draftRoot(): { root: string; drafts: string; dispose(): void } {
  const root = mkdtempSync(join("/mnt/tmp", "pws-c1-authoring-"));
  cpSync(CATALOG_ROOT, join(root, "scenarios", "catalog", "workflow-verdict-routing"), { recursive: true });
  const drafts = join(root, "scenarios", "drafts");
  mkdirSync(drafts, { recursive: true });
  return { root, drafts, dispose: () => rmSync(root, { recursive: true, force: true }) };
}

/** Writes the published carrier as a draft bound to `binding`, returning the draft path. */
function draftOf(leg: MigrationLeg, binding: AuthoringBinding, drafts: string): string {
  const document = carrierDocument(leg);
  document["target"] = { path: binding.target.path, sha256: binding.target.sha256 };
  const path = join(drafts, basename(leg.docPath).replace(/\.(scenario|pack)\.json$/u, "") + ".authoring." + (leg.isPack ? "pack" : "scenario") + ".json");
  writeFileSync(path, JSON.stringify(document, null, 2) + "\n");
  return path;
}

async function runAuthoringJson(leg: MigrationLeg, binding: AuthoringBinding, drafts: string, root: { cwd: string; homeDir: string }): Promise<RanScenarioCase> {
  const path = draftOf(leg, binding, drafts);
  return ran(await runJsonScenarioCase({ path, ...(leg.isPack ? { case: leg.caseName } : {}), cwd: root.cwd, homeDir: root.homeDir, env: {} }));
}

test("the frozen authoring bytes are the R14 authoring bytes and nothing else", () => {
  const bytes = readFileSync(AUTHORING_FIXTURE);
  assert.equal(sha256(bytes), AUTHORING_FIXTURE_SHA256, "the committed fixture no longer hashes to the R14 authoring digest");
  assert.equal(
    relative(ROOT, AUTHORING_FIXTURE).split("\\").join("/").startsWith("test/"),
    true,
    "the frozen authoring bytes must stay outside scenarios/catalog, so they are never published",
  );
  for (const leg of LEGS) {
    const provenance = carrierProvenance(leg);
    if (provenance.authoring.recordedBy !== "frozen-fixture") continue;
    assert.equal(provenance.authoring.sha256, AUTHORING_FIXTURE_SHA256, leg.caseName + ": the carrier's authoring digest is not the frozen bytes");
  }
});

test("the published targets hash to the pinned digests the carriers declare", () => {
  const pinnedByFamily = new Map<string, string>();
  for (const leg of LEGS) {
    const provenance = carrierProvenance(leg);
    const bytes = readFileSync(join(ROOT, provenance.target.path));
    assert.equal(sha256(bytes), provenance.target.sha256, leg.caseName + ": the published target asset is not the pin");
    pinnedByFamily.set(provenance.target.path, provenance.target.sha256);
  }
  assert.equal(pinnedByFamily.get("scenarios/catalog/workflow-verdict-routing/targets/wayfinder-loop.js"), PINNED_AETHER_SHA256);
  assert.equal(pinnedByFamily.get("scenarios/catalog/workflow-verdict-routing/targets/lm-delivery-loop.js"), PINNED_LIVINGMEMORY_SHA256);
});

test("every leg with surviving authoring bytes replays identically at authoring time", async (t) => {
  const layout = draftRoot();
  const fixture = makeRunRoot();
  try {
    let replayed = 0;
    for (const leg of LEGS) {
      if (!replayable(leg)) continue;
      replayed += 1;
      await t.test("authoring replay " + leg.carrier + "--" + leg.caseName, async () => {
        const binding = authoringBinding(leg);
        const ts: ScenarioRunResult = await runTsLeg(leg, { ...fixture, target: binding.target });
        const json = await runAuthoringJson(leg, binding, layout.drafts, fixture);
        const left = snapshot(ts);
        const right = snapshot(json.run);
        assert.equal(right.outcome, left.outcome, leg.caseName + ": execution outcome diverged on the authoring bytes");
        assert.deepEqual(right.calls, left.calls, leg.caseName + ": the launch sequence or a dispatch's params diverged on the authoring bytes");
        assert.equal(right.verdict, left.verdict, leg.caseName + ": the verdict diverged on the authoring bytes");
        assert.deepEqual(right.failedChecks, left.failedChecks, leg.caseName + ": the failure set diverged on the authoring bytes");
        assert.deepEqual(right.failedChecks, [], leg.caseName + ": the leg must be green on the bytes it was authored against");
      });
    }
    assert.equal(replayed, 17, "12 carried R14 legs plus the five a5xx legs authored against the pinned bytes");
  } finally {
    fixture.dispose();
    layout.dispose();
  }
});

test("the pinned-authoring legs name both digests as the same digest, and are not called re-anchored", () => {
  let pinnedAuthored = 0;
  for (const leg of LEGS) {
    const provenance = carrierProvenance(leg);
    if (provenance.authoring.recordedBy !== "pinned") continue;
    pinnedAuthored += 1;
    assert.equal(provenance.authoring.sha256, provenance.target.sha256, leg.caseName + ": a pinned-authored leg's two digests must be one digest");
    assert.equal(provenance.authoring.recoverable, true);
    assert.notEqual(provenance.authoring.sha256, AUTHORING_FIXTURE_SHA256, leg.caseName + ": a leg authored against the pinned bytes cannot carry the pre-re-anchor digest");
  }
  assert.equal(pinnedAuthored, 5, "the five legs frozen by pi-workflow-simulator#71");
});

test("R15 declares its authoring bytes unrecoverable: pinned replay is the only evidence", () => {
  const fixtures = readdirSync(join(ROOT, "test/scenario/fixtures"));
  const digests = new Map(fixtures.map((name) => [name, sha256(readFileSync(join(ROOT, "test/scenario/fixtures", name)))]));
  let checked = 0;
  for (const leg of LEGS) {
    const provenance = carrierProvenance(leg);
    if (provenance.authoring.recordedBy !== "ts-module") continue;
    checked += 1;
    assert.equal(provenance.authoring.recoverable, false, leg.caseName + ": #69 point 3 requires the wording `unrecoverable` to be a recorded fact, not a reader's inference");
    assert.equal(authoringBinding(leg).authoringBytesAvailable, false, leg.caseName + ": a leg without authoring bytes cannot pretend to replay them");
    assert.equal(
      [...digests.values()].includes(provenance.authoring.sha256),
      false,
      leg.caseName + ": a test fixture claims to hold bytes that do not exist; R15's evidence is the pinned replay only",
    );
    const note = JSON.stringify(carrierDocument(leg));
    assert.match(note, /unrecoverable/u, leg.caseName + ": the carrier's source note must say the authoring bytes are unrecoverable");
  }
  assert.equal(checked, 13, "the thirteen R15 legs are the re-anchor that #69 point 3 allows");
});
