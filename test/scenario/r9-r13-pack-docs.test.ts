/**
 * R9-R13 documentation and defect-ticket reconciliation (lane C3, pi-workflow-simulator#67).
 *
 * Map #37's close-out list names four open defects the migration has to absorb (#30, #31,
 * #32, #34; #36 is C5's). "Absorbed" is only checkable if two independent records agree:
 *
 * - each carrier declares the tickets it reproduces in `meta.source.issues` (a published
 *   catalog field, validated by the catalog profile), and
 * - this file states which carrier + case fixes which ticket, as data.
 *
 * Comparing them both ways means neither a carrier can quietly drop its ticket nor this table
 * can claim a fix no published carrier names. The docs half pins the other deliverable: the
 * author guide and README must not still tell a reader to run a `.ts` scenario, and the
 * historical legs must be labelled as history rather than silently disappearing.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ALL_LEGS } from "../../docs/incidents/ledger.ts";
import { LEG_ROWS, ROOT, carrierDocument, caseOf } from "./r9-r13-pack.ts";

/** The defect tickets this migration absorbs, each pinned to the carrier case that fixes it. */
const RECONCILIATION: Readonly<Record<string, readonly { carrier: string; caseName: string | null }[]>> = {
  "pi-workflow-simulator#30": [{ carrier: "loop-resume-rounds", caseName: null }],
  "pi-workflow-simulator#31": [
    { carrier: "loop", caseName: "negated-contradiction" },
    { carrier: "loop", caseName: "block-not-last" },
  ],
  "pi-workflow-simulator#32": [
    { carrier: "worker-fails-barrier", caseName: null },
    { carrier: "worker-fails-barrier-2", caseName: null },
  ],
  "pi-workflow-simulator#34": [{ carrier: "loop", caseName: "stall" }],
  // R16/R17 (pi-workflow-simulator#81): the two archived Aether legs are incident replays,
  // so each names its own defect ticket back instead of claiming a synthetic rationale.
  "Aether#557": [{ carrier: "clean-pass-4", caseName: null }],
  "Aether#558": [{ carrier: "clean-pass-5", caseName: null }],
};

/** `meta.source.issues` of the document a carrier lives in (packs keep it in `meta`). */
function declaredIssues(carrier: string): readonly string[] {
  const row = LEG_ROWS.find((entry) => entry.carrier === carrier);
  if (row === undefined) throw new Error("no leg row for carrier " + carrier);
  const document = carrierDocument(row);
  const root = document["source"] as { issues?: readonly string[] } | undefined;
  const meta = (document["meta"] as Record<string, unknown>)["source"] as { issues?: readonly string[] } | undefined;
  return (root ?? meta)?.issues ?? [];
}

test("each defective ticket is fixed by a published carrier that names it back", () => {
  for (const [issue, entries] of Object.entries(RECONCILIATION)) {
    for (const entry of entries) {
      const row = LEG_ROWS.find((candidate) => candidate.carrier === entry.carrier && candidate.caseName === entry.caseName);
      assert.ok(row !== undefined, issue + ": " + entry.carrier + "/" + String(entry.caseName) + " is not a published case");
      assert.equal(declaredIssues(entry.carrier).includes(issue), true, entry.carrier + " does not name " + issue + " in meta.source.issues");
      const checks = caseOf(row)["checks"] as readonly { name: string }[];
      assert.ok(checks.length > 0, entry.carrier + "/" + String(entry.caseName) + " must assert something");
    }
  }
});

test("the reverse direction holds: every declared issue is one this migration absorbs", () => {
  const absorbed = new Set(Object.keys(RECONCILIATION));
  const declared = new Set<string>();
  for (const carrier of new Set(LEG_ROWS.map((row) => row.carrier))) {
    for (const issue of declaredIssues(carrier)) {
      assert.equal(absorbed.has(issue), true, carrier + " names " + issue + ", which no reconciliation row covers");
      assert.equal(
        RECONCILIATION[issue]?.some((entry) => entry.carrier === carrier),
        true,
        carrier + " names " + issue + " but the reconciliation table does not list it",
      );
      declared.add(issue);
    }
  }
  assert.deepEqual([...declared].sort(), [...absorbed].sort(), "every absorbed ticket must be named by at least one carrier");
});

test("carriers that fix no defect ticket say so with a rationale instead of inventing one", () => {
  const absorbing = new Set(Object.values(RECONCILIATION).flatMap((entries) => entries.map((entry) => entry.carrier)));
  for (const carrier of new Set(LEG_ROWS.map((row) => row.carrier))) {
    if (absorbing.has(carrier)) continue;
    const row = LEG_ROWS.find((entry) => entry.carrier === carrier) as (typeof LEG_ROWS)[number];
    const document = carrierDocument(row);
    const source = (row.caseName === null ? document["source"] : (document["meta"] as Record<string, unknown>)["source"]) as Record<string, unknown>;
    assert.equal(source["kind"], "synthetic", carrier + " is a dispatch replay, so its source must be synthetic");
    assert.equal(typeof source["rationale"], "string", carrier + " must state why it is authored evidence");
    assert.equal((source["rationale"] as string).length >= 40, true, carrier + ": the rationale is too short to be a reason");
  }
});

test("the ledger carries every published leg with its carrier's declaration", () => {
  const byId = new Map(ALL_LEGS.map((leg) => [leg.id, leg]));
  assert.equal(ALL_LEGS.length >= LEG_ROWS.length, true, "the ledger must cover the migrated legs");
  for (const row of LEG_ROWS) {
    const leg = [...byId.values()].find((candidate) => candidate.scenarioPath === row.document && (candidate.caseName ?? null) === row.caseName);
    assert.ok(leg !== undefined, row.carrier + "/" + String(row.caseName) + " has no ledger row");
    assert.equal(leg.verdict, (caseOf(row)["expect"] as { verdict: string }).verdict, leg.id + ": the ledger declares a different verdict");
    assert.deepEqual([...leg.failedChecks], [], leg.id + ": a migrated leg is green, so it declares no failed check");
    assert.equal(leg.targetSha256, (carrierDocument(row)["target"] as { sha256: string }).sha256, leg.id + ": the ledger pins a different target digest");
  }
});

test("the docs no longer ask a reader to run a TypeScript scenario", () => {
  const docs = ["README.md", "docs/USAGE.md"];
  for (const doc of docs) {
    const text = readFileSync(join(ROOT, doc), "utf8");
    const offenders = text
      .split("\n")
      .filter((line) => /pi-workflow-simulator (run|validate)\b/.test(line) && /(^|\s)\S+\.ts(\s|$)/.test(line) && !line.includes("--catalog-id"));
    assert.deepEqual(offenders, [], doc + " still shows a runnable .ts command: " + JSON.stringify(offenders));
    assert.equal(/--catalog-id/.test(text), true, doc + " must show the catalogId form");
    assert.equal(/validate\b/.test(text), true, doc + " must show the validate entry point");
  }
});

test("the retired TypeScript legs are labelled as deleted, not silently removed", () => {
  // C5 retired the legs themselves (pi-workflow-simulator#68), so the label changed from
  // "历史" to "已删除". The guard keeps its job: the docs must say what happened to the TS
  // shape, must still name the published families, and must name the #36 boundary.
  const usage = readFileSync(join(ROOT, "docs", "USAGE.md"), "utf8");
  assert.equal(usage.includes("## 2. 场景形状（TS 模块形态 = 已删除）"), true, "the TS shape section must be marked deleted");
  assert.equal(usage.includes("已删除"), true, "USAGE must say the loader and the legs are gone");
  assert.equal(usage.includes("scenario.unsupported-format"), true, "USAGE must name the refusal a TS input gets now");
  assert.equal(usage.includes("round-loop-gating") && usage.includes("governed-lane-barrier"), true, "USAGE must name the two new families");
  assert.equal(usage.includes("#36"), true, "USAGE must name the ESM-loader retirement ticket, so the boundary is explicit");
});
