import test from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { PACKAGE_ROOT, resolveCatalogReference } from "../../src/catalog/index.ts";
import { compileScenarioCase } from "../../src/scenario/compile/index.ts";
import { LEGS, carrierDocument, carrierTarget, caseOf, census, packagePath, teethControlOf, type MigrationLeg } from "./r14-r15-pack.ts";

/**
 * R14/R15 pack contract guards (lane C1, pi-workflow-simulator#64).
 *
 * Four invariants the teeth and differential tests cannot express:
 *
 * - **no silent assertion loss**: dropping one check from a published case leaves a
 *   document that still compiles, so only the migration census can see it;
 * - **no silent re-anchor**: a carrier whose target digest differs from the legacy
 *   module must record the authoring-time digest, the digest it pinned, and the
 *   evidence decision that allowed the re-anchor (contract #44 section Q5);
 * - **selector closure**: a case may not override the pack's target/args/context, a
 *   single scenario may not be given a case, a pack may not run without one;
 * - **catalog reachability**: every migrated case resolves through the published
 *   index exactly as a consumer would.
 */

function legOf(carrier: string, caseName: string): MigrationLeg {
  const found = LEGS.find((leg) => leg.carrier === carrier && leg.caseName === caseName);
  if (found === undefined) throw new Error("no leg " + carrier + "/" + caseName);
  return found;
}

test("dropping one assertion still compiles, so the census is what catches it", () => {
  const leg = legOf("wayfinder-a552", "clean-pass");
  const document = carrierDocument(leg);
  const target = (document["cases"] as Record<string, unknown>[]).find((entry) => entry["name"] === leg.caseName) as Record<string, unknown>;
  const dropped = "one-round-launches-worker-then-reviewer";
  assert.ok((target["checks"] as { name: string }[]).some((check) => check.name === dropped), "fixture precondition: the check exists");

  const stripped = structuredClone(document);
  const strippedCase = (stripped["cases"] as Record<string, unknown>[]).find((entry) => entry["name"] === leg.caseName) as Record<string, unknown>;
  const checks = strippedCase["checks"] as { name: string }[];
  checks.splice(checks.findIndex((check) => check.name === dropped), 1);

  // Written at a real catalog path: the profile is derived from the location, so
  // the stripped pack is a *valid* document, not a malformed one.
  const root = mkdtempSync(join("/mnt/tmp", "pws-c1-teeth-strip-"));
  try {
    const dir = join(root, "scenarios/catalog/workflow-verdict-routing");
    mkdirSync(dir, { recursive: true });
    // The stripped pack keeps its pinned target, so the temp package must hold the
    // same frozen asset bytes (W9/oracle ruling: the pointer is package-relative).
    const pinned = carrierTarget(leg);
    const targetCopy = join(root, ...pinned.path.split("/"));
    mkdirSync(dirname(targetCopy), { recursive: true });
    copyFileSync(packagePath(pinned.path), targetCopy);
    const path = join(dir, "stripped.pack.json");
    writeFileSync(path, JSON.stringify(stripped, null, 2) + "\n");
    const compiled = compileScenarioCase({ path, case: leg.caseName });
    assert.equal(compiled.status, "compiled", "a removed assertion must not make the pack invalid; only the census can see it: " + JSON.stringify(compiled));

    const result = census(Object.keys(leg.definition.checks), checks.map((check) => check.name));
    assert.deepEqual(result.missing, [dropped], "the census must name exactly the assertion that vanished");
    assert.deepEqual(result.orphans, []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a carrier may not re-anchor its target without recording the decision", () => {
  let reAnchored = 0;
  for (const leg of LEGS) {
    const document = carrierDocument(leg);
    const meta = document["meta"] as Record<string, unknown>;
    const source = (leg.isPack ? meta["source"] : document["source"]) as Record<string, unknown> | undefined;
    const note = typeof source?.["note"] === "string" ? (source["note"] as string) : "";
    const pinned = carrierTarget(leg).sha256;
    const authoring = leg.definition.target.sha256;
    if (pinned === authoring) continue;
    reAnchored += 1;
    assert.match(note, new RegExp(authoring, "u"), leg.caseName + ": the carrier re-anchored without recording the authoring-time digest " + authoring);
    assert.ok(note.includes(pinned), leg.caseName + ": the note must name the digest it pinned instead (" + pinned + ")");
    assert.match(note, /pi-workflow-simulator#[1-9][0-9]*/u, leg.caseName + ": the re-anchor must cite the evidence decision that allowed it");
  }
  assert.equal(reAnchored, LEGS.length, "every migrated leg is re-anchored; a leg that is not would mean this guard silently stopped checking");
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
      const target = (document["cases"] as Record<string, unknown>[]).find((entry) => entry["name"] === leg.caseName) as Record<string, unknown>;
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

test("every published case names a teeth control with a non-empty declared failure set", () => {
  for (const leg of LEGS) {
    const control = teethControlOf(leg);
    assert.notEqual(control.failedChecks.length, 0, leg.caseName + ": a control that declares no failure cannot prove one");
    assert.equal(new Set(control.failedChecks).size, control.failedChecks.length, leg.caseName + ": a failing check may be named once");
    assert.equal(control.kind === "mutation" || control.kind === "defect-reproduction", true, leg.caseName + ": unknown teeth kind " + control.kind);
  }
  assert.equal(caseOf(legOf("wayfinder-a552", "clean-pass"))["teeth"] !== undefined, true);
});
