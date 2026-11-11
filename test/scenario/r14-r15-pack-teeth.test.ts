import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PACKAGE_ROOT, resolveCatalogReference } from "../../src/catalog/index.ts";
import { compileScenarioCase } from "../../src/scenario/compile/index.ts";
import type { ScenarioDefinition } from "../../src/contracts/scenario.ts";
import {
  LEGS,
  carrierDocument,
  caseOf,
  census,
  failedChecksOf,
  makeRunRoot,
  mappedFailure,
  ran,
  runCase,
  runTsLeg,
  tsNameOf,
  type MigrationLeg,
} from "./r14-r15-pack.ts";

/**
 * R14/R15 pack teeth (lane C1, pi-workflow-simulator#64).
 *
 * The migration differential proves the JSON case *passes* where the TS leg
 * passes. That is half a proof: a check that can never fail would satisfy it just
 * as well. This file closes the other half, in three layers:
 *
 * 1. **Behavioural defect reproduction** - two legs are replayed with the carrier
 *    really misbehaving (a stalled mechanism that reports PASS, a capped lane that
 *    stops early). The TS leg and the JSON case must go red on the *same*
 *    mechanism: the JSON failure set must be exactly the mapped decomposition of
 *    the TS failure set, and the catalog's own declared teeth control must name
 *    that very set.
 * 2. **Assertion loss** - dropping one check from a published case leaves a
 *    document that still compiles, so only the migration census can catch it. The
 *    census is run against such a stripped copy and must name the exact check.
 * 3. **Selector closure** - a case may not override the pack's target/args/context,
 *    a single scenario may not be given a case, and a pack may not be run without
 *    one (contract #43 sections 1-2).
 */

/** The carrier's own PASS text, so a defect can hand the carrier a green review. */
const PASS_TEXT = ["VERDICT: PASS", "CONTRADICTION: no"].join("\n");

function legOf(carrier: string, caseName: string): MigrationLeg {
  const found = LEGS.find((leg) => leg.carrier === carrier && leg.caseName === caseName);
  if (found === undefined) throw new Error("no leg " + carrier + "/" + caseName);
  return found;
}

/** The behavioural defects: the result index whose review output flips to PASS. */
const DEFECTS: readonly { readonly leg: MigrationLeg; readonly reviewIndex: number; readonly why: string }[] = [
  { leg: legOf("wayfinder-a552", "stall-identity"), reviewIndex: 3, why: "a repeated mechanism that the reviewer suddenly passes" },
  { leg: legOf("delivery", "capped"), reviewIndex: 5, why: "the last round of a capped lane passing instead of exhausting the cap" },
];

function defectDefinition(leg: MigrationLeg, reviewIndex: number): ScenarioDefinition {
  const results = JSON.parse(JSON.stringify(leg.definition.results)) as { return?: Record<string, unknown> }[];
  const entry = results[reviewIndex];
  if (entry?.return === undefined) throw new Error("the defect targets a review result the leg does not declare");
  entry.return["output"] = PASS_TEXT;
  // SAFETY: the array was produced by round-tripping the leg's own validated table,
  // and only one return.output string was replaced.
  return { ...leg.definition, results: results as unknown as ScenarioDefinition["results"] };
}

test("a behavioural carrier defect reds the same mechanism on both sides", async (t) => {
  for (const defect of DEFECTS) {
    await t.test("defect on " + defect.leg.carrier + "--" + defect.leg.caseName, async () => {
      const fixture = makeRunRoot();
      try {
        const ts = await runTsLeg(defect.leg, { ...fixture, definition: defectDefinition(defect.leg, defect.reviewIndex) });
        assert.equal(ts.verdict, "VIOLATION", defect.why + " must be a violation, not a pass");
        const tsFailed = failedChecksOf(ts);
        assert.ok(tsFailed.length > 0, "the TS leg must name the assertions the defect breaks");

        const json = ran(await runCase(defect.leg, { ...fixture, mutation: true }));
        assert.equal(json.run.verdict, "VIOLATION");

        const tsNames = Object.keys(defect.leg.definition.checks);
        const jsonNames = (caseOf(defect.leg)["checks"] as { name: string }[]).map((check) => check.name);
        const jsonFailed = failedChecksOf(json.run);

        // Same mechanism, both ways: no JSON failure may fall outside the mapped
        // closure, and every failed TS assertion must have at least one failed JSON
        // counterpart (a decomposed check may keep some of its aspects green).
        const closure = mappedFailure(jsonNames, tsNames, tsFailed);
        assert.deepEqual(
          jsonFailed.filter((name) => !closure.includes(name)),
          [],
          defect.leg.caseName + ": the JSON case red on something the TS leg did not",
        );
        for (const tsName of tsFailed) {
          const owners = jsonFailed.filter((name) => tsNameOf(name, [tsName]) === tsName);
          assert.ok(owners.length > 0, defect.leg.caseName + ": the JSON case stayed green on " + tsName + ", which the TS leg failed");
        }

        const control = (((caseOf(defect.leg)["teeth"] as Record<string, unknown>)["controls"] as Record<string, unknown>[]) ?? [])[0];
        assert.equal(control?.["kind"], "defect-reproduction", "the behavioural witness must be declared as a defect reproduction");
        assert.deepEqual(
          [...((control["failedChecks"] as string[]) ?? [])].sort(),
          jsonFailed,
          defect.leg.caseName + ": the catalog's declared teeth set must be the set the rerun really produced",
        );
      } finally {
        fixture.dispose();
      }
    });
  }
});

test("dropping one assertion still compiles, so the census is what catches it", () => {
  const leg = legOf("wayfinder-a552", "clean-pass");
  const document = carrierDocument(leg);
  const cases = document["cases"] as Record<string, unknown>[];
  const target = cases.find((entry) => entry["name"] === leg.caseName) as Record<string, unknown>;
  const checks = target["checks"] as { name: string }[];
  const dropped = "one-round-launches-worker-then-reviewer";
  assert.ok(checks.some((check) => check.name === dropped), "fixture precondition: the check exists");

  const stripped = structuredClone(document);
  const strippedCase = (stripped["cases"] as Record<string, unknown>[]).find((entry) => entry["name"] === leg.caseName) as Record<string, unknown>;
  (strippedCase["checks"] as { name: string }[]).splice(
    (strippedCase["checks"] as { name: string }[]).findIndex((check) => check.name === dropped),
    1,
  );

  // Written at a real catalog path: the profile is derived from the location, so
  // the stripped pack is a *valid* document, not a malformed one.
  const root = mkdtempSync(join("/mnt/tmp", "pws-c1-teeth-strip-"));
  try {
    const dir = join(root, "scenarios/catalog/workflow-verdict-routing");
    mkdirSync(dir, { recursive: true });
    const path = join(dir, "stripped.pack.json");
    writeFileSync(path, JSON.stringify(stripped, null, 2) + "\n");
    const compiled = compileScenarioCase({ path, case: leg.caseName });
    assert.equal(compiled.status, "compiled", "a removed assertion must not make the pack invalid; only the census can see it: " + JSON.stringify(compiled));

    const tsNames = Object.keys(leg.definition.checks);
    const jsonNames = (strippedCase["checks"] as { name: string }[]).map((check) => check.name);
    const result = census(tsNames, jsonNames);
    assert.deepEqual(result.missing, [dropped], "the census must name exactly the assertion that vanished");
    assert.deepEqual(result.orphans, []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a case may not override the pack's target, args or context", () => {
  const leg = legOf("wayfinder-a552", "clean-pass");
  const root = mkdtempSync(join("/mnt/tmp", "pws-c1-teeth-override-"));
  try {
    const dir = join(root, "scenarios/catalog/workflow-verdict-routing");
    mkdirSync(dir, { recursive: true });
    const overrides: Record<string, unknown> = {
      target: { path: "/mnt/tmp/other-target.js", sha256: "0".repeat(64) },
      args: { runTag: "a-different-dispatch" },
      context: { cwd: "/mnt/tmp/other-cwd" },
    };
    for (const [field, value] of Object.entries(overrides)) {
      const document = structuredClone(carrierDocument(leg));
      const cases = document["cases"] as Record<string, unknown>[];
      const target = cases.find((entry) => entry["name"] === leg.caseName) as Record<string, unknown>;
      target[field] = value;
      const path = join(dir, "override-" + field + ".pack.json");
      writeFileSync(path, JSON.stringify(document, null, 2) + "\n");
      const outcome = compileScenarioCase({ path, case: leg.caseName });
      assert.equal(outcome.status, "invalid", "a case overriding " + field + " must be refused");
      const issues = outcome.status === "invalid" ? outcome.issues : [];
      assert.deepEqual(
        issues.map((issue) => [issue.code, issue.pointer]),
        [["unknown-field", "/cases/0/" + field]],
        "the refusal must name the offending case field, got " + JSON.stringify(issues),
      );
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("selector closure: a pack needs a case, a single scenario refuses one", () => {
  const pack = legOf("wayfinder-a552", "clean-pass");
  const single = legOf("wayfinder-a554", "wayfinder-a554");

  const withoutCase = compileScenarioCase({ path: pack.docPath });
  assert.equal(withoutCase.status, "usage-error");
  assert.equal(withoutCase.status === "usage-error" ? withoutCase.usage.code : "", "case-required");

  const withCase = compileScenarioCase({ path: single.docPath, case: "clean-pass" });
  assert.equal(withCase.status, "usage-error");
  assert.equal(withCase.status === "usage-error" ? withCase.usage.code : "", "case-not-allowed");

  const unknownCase = compileScenarioCase({ path: pack.docPath, case: "not-a-case" });
  assert.equal(unknownCase.status, "usage-error", "an unknown case name must be refused, not guessed");
  assert.equal(unknownCase.status === "usage-error" ? unknownCase.usage.code : "", "unknown-case");
});

test("every migrated case is reachable through the published catalog index", () => {
  for (const leg of LEGS) {
    const catalogId = "workflow-verdict-routing/" + leg.carrier + (leg.isPack ? "--" + leg.caseName : "");
    const resolved = resolveCatalogReference({ packageRoot: PACKAGE_ROOT, catalogId });
    assert.equal(resolved.ok, true, catalogId + " does not resolve: " + JSON.stringify(resolved));
    if (!resolved.ok) continue;
    assert.equal(resolved.resolved.path, leg.docPath, catalogId + " resolved to a different document");
    assert.equal(resolved.resolved.caseName, leg.isPack ? leg.caseName : null, catalogId + " resolved to a different case");
  }
});
