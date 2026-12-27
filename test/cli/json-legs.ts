/**
 * The five exit-code legs, as JSON v2 drafts (pi-workflow-simulator#68).
 *
 * They used to be committed TypeScript modules under `scenarios/e2e/**` (now
 * `test/scenarios/**`, the fixture tree; #66 moved them out of the scenario land) and reached
 * the CLI through the retired module loader. The exit-code contract did not change
 * with the cutover, so the *contract* rows stay exactly as they were - 0 matched, 1
 * unmatched, 2 refused, 3 UNSUPPORTED, 4 SIMULATION_ERROR - and only the input
 * language moved: a temporary package root with draft documents, run through the one
 * pipeline there is.
 *
 * Two rows are deliberately spelled differently than before, because the mechanism
 * that produced them changed and the difference is the point:
 *
 * - **exit 2** is now produced by a `.ts` scenario path: the refusal is
 *   `scenario.unsupported-format`, i.e. the same row the ticket's negative control
 *   names. A refused *document* (invalid bytes) is exercised separately by
 *   `test/cli/json-run.test.ts` and `test/scenario/json/loading.test.ts`;
 * - **exit 3 / exit 4** are produced by draft documents whose targets trigger an
 *   unmodelled capability and a launch the result table never describes. Both were
 *   `scenarios/e2e/**` modules (today `test/scenarios/**`); the target scripts below are the same mechanism, and
 *   the scenario side is now data.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sha256Of } from "../scenario/compile/fixtures.ts";
import { DRAFT_SINGLE, makeV2Fixture, type V2Fixture } from "../report/v2-fixtures.ts";

/** The target that touches one unmodelled surface, catches the refusal and claims PASS. */
const UNSUPPORTED_TARGET = [
  "const attempts = [];",
  'try { await runs.host("ci", { kind: "command", command: "npm test", timeoutMs: 1000 }); attempts.push("runs.host:settled"); } catch { attempts.push("runs.host:caught"); }',
  'return { surface: "runs.host", attempts: attempts, claim: "PASS" };',
].join("\n");

/** The target that launches a key the result table never describes. */
const UNKNOWN_CALL_TARGET = 'const ghost = await runs.run("ghost", { agent: "worker", task: "a launch no scenario entry describes" });\nreturn ghost.output;\n';

const MISMATCH = "scenarios/drafts/incident/run-1/mismatch.scenario.json";
const UNSUPPORTED = "scenarios/drafts/incident/run-1/unsupported.scenario.json";
const FAULT = "scenarios/drafts/incident/run-1/fault.scenario.json";

export interface ExitLeg {
  readonly id: string;
  readonly exitCode: 0 | 1 | 2 | 3 | 4;
  readonly category: string;
  readonly verdict: string | null;
  readonly faults: readonly string[];
  readonly matched: boolean | null;
  /** Absolute path the CLI and the Codemode tool are given. */
  readonly scenarioPath: string;
}

export interface ExitLegFixture {
  readonly fixture: V2Fixture;
  readonly legs: readonly ExitLeg[];
  /** A path that is a file where an artifacts *root* is expected: a write that must fail. */
  readonly blockedArtifactsRoot: string;
  dispose(): void;
}

/** A target script written under the draft's own directory, with its digest. */
function writeTarget(fixture: V2Fixture, relative: string, content: string): { path: string; sha256: string } {
  const absolute = fixture.base.writeRaw(relative, content);
  return { path: relative, sha256: sha256Of(absolute) };
}

export function makeExitLegs(): ExitLegFixture {
  const fixture = makeV2Fixture();
  const drafts = join(fixture.root, "scenarios", "drafts", "incident", "run-1");

  fixture.base.write(DRAFT_SINGLE, fixture.base.single());

  // exit 1: the run is green, the prediction is not.
  // The run is green and the prediction is red: a VIOLATION expectation needs the
  // failing check it names, so the document is *valid* and the run *succeeds* - only
  // the reproduction comparison misses, which is what exit 1 means.
  fixture.base.write(MISMATCH, fixture.base.single({ expect: { verdict: "VIOLATION", failedChecks: ["verdict-is-pass"] } }));

  // exit 3: an unmodelled capability outranks every check.
  const unsupportedTarget = writeTarget(fixture, "scenarios/drafts/incident/run-1/targets/unsupported.js", UNSUPPORTED_TARGET);
  fixture.base.write(UNSUPPORTED, {
    contractVersion: 2,
    meta: { family: "workflow-closeout", name: "unsupported-surface", title: "One unmodelled capability" },
    target: unsupportedTarget,
    args: { surface: "runs.host" },
    results: [],
    checks: [{ name: "the-script-still-claims-pass", predicate: "result.field@1", with: { path: "/claim", op: "equals", expected: "PASS" } }],
    expect: { verdict: "UNSUPPORTED" },
  });

  // exit 4: a launch the table never describes is a runner fault, not a verdict.
  const faultTarget = writeTarget(fixture, "scenarios/drafts/incident/run-1/targets/ghost.js", UNKNOWN_CALL_TARGET);
  fixture.base.write(FAULT, {
    contractVersion: 2,
    meta: { family: "workflow-closeout", name: "ghost-launch", title: "A launch the table never describes" },
    target: faultTarget,
    args: {},
    // The table describes nothing: the target's own launch is the defect, exactly as
    // the retired `test/scenarios/errors/unknown-call.ts` leg had it. An entry here
    // would add an `unconsumed-entry` fault the leg is not about.
    results: [],
    // The refused launch stays recorded as evidence, which is the fact the original
    // JS check asserted; the verdict is decided by the fault, not by this check.
    checks: [{ name: "the-unknown-launch-is-refused", predicate: "launch.count@1", with: { key: "ghost", expected: 1 } }],
    expect: { verdict: "SIMULATION_ERROR" },
  });

  // exit 2: the retired suffix. Written as a real file so the refusal is about the
  // bytes on disk and not about a path that happens to be absent.
  mkdirSync(join(fixture.root, "legacy"), { recursive: true });
  const legacy = join(fixture.root, "legacy", "retired-scenario.ts");
  writeFileSync(legacy, "export default {};\n");

  const blocked = mkdtempSync(join("/mnt/tmp", "pws-c5-blocked-"));
  const blockedArtifactsRoot = join(blocked, "artifacts-file");
  writeFileSync(blockedArtifactsRoot, "not a directory\n");

  const legs: readonly ExitLeg[] = [
    { id: "exit-0", exitCode: 0, category: "expectation-matched", verdict: "PASS", faults: [], matched: true, scenarioPath: fixture.base.pathOf(DRAFT_SINGLE) },
    { id: "exit-1", exitCode: 1, category: "expectation-unmatched", verdict: "PASS", faults: [], matched: false, scenarioPath: fixture.base.pathOf(MISMATCH) },
    { id: "exit-2", exitCode: 2, category: "preflight-refused", verdict: null, faults: [], matched: null, scenarioPath: legacy },
    { id: "exit-3", exitCode: 3, category: "unsupported", verdict: "UNSUPPORTED", faults: [], matched: true, scenarioPath: fixture.base.pathOf(UNSUPPORTED) },
    { id: "exit-4", exitCode: 4, category: "simulation-error", verdict: "SIMULATION_ERROR", faults: ["unknown-call"], matched: true, scenarioPath: fixture.base.pathOf(FAULT) },
  ];

  return {
    fixture,
    legs,
    blockedArtifactsRoot,
    dispose() {
      fixture.dispose();
      rmSync(blocked, { recursive: true, force: true });
    },
  };
}
