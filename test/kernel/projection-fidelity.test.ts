import test from "node:test";
import assert from "node:assert/strict";
import { createSimulationKernel } from "../../src/kernel/index.ts";
import { programmableLaunch } from "../support/programmable-launch.ts";
import type { LaunchChildResult } from "../../src/contracts/launch.ts";

/**
 * Projection fidelity at the launch boundary (pi-workflow-simulator#66 B1-a).
 *
 * The host's child result is not just `{ ok, output }`: a run that saved its result
 * to a file also reports **where** (`outputReference`) and **which files it produced**
 * (`artifactPaths`) - the vendored contract declares both
 * (`WorkflowScriptChildResult`, scripted-workflow.ts:1136/1144) and the published
 * catalog results already spell `outputReference` (wayfinder-a552.pack.json:87,
 * 98, ...). A workflow script uses exactly that pair to decide whether the report it
 * bound with `params.output` is the report it got back: the carrier's
 * `reportMissing()` (targets/wayfinder-loop.js:309-318) rejects a receipt whose
 * `outputReference` points elsewhere - the `report-missing` refusal is a *separate*
 * reason from "the verdict line did not parse".
 *
 * The simulator used to project the child result onto `{ ok, output, ... }` with
 * `artifactPaths` hard-coded to `[]` and `outputReference` dropped, so a script could
 * never see a mismatched receipt: every report-binding criterion was blind, and the
 * `REPORT_MISSING` branch of both published carriers was unreachable. That is a
 * projection defect, not a missing feature - the fact exists upstream, the boundary
 * loses it. These two cases pin both directions: the pair survives when the child
 * reports it, and nothing is invented when it does not.
 */

/** A child result exactly as the host returns it for a saved-output agent. */
const REFERENCE = "/mnt/tmp/tmp/a552/A0/reports/review-round-1.md";

/**
 * `structuredOutput` exactly as the host parses it from an agent's declared
 * `outputSchema` (pi-workflow-simulator#109). Arrays and booleans are part of the
 * fixture so a projection that reserialized or reshaped the value could not pass the
 * identity assertion below.
 */
const STRUCTURED = { verdict: "PASS", evidence: ["gate"], writeset: ["src/a.ts"], intent: "aligned", passed: true };

/**
 * Spelled as a plain `LaunchChildResult` literal, with no cast: while the contract did
 * not declare these fields this file could only *reach* them through one (the red
 * evidence for #66 B1-a was written that way), and now a contract that dropped any of
 * them again would stop compiling - a cheaper guard in front of the behavioural one below.
 */
function hostChildResult(): LaunchChildResult {
  return {
    ok: true,
    output: "review body",
    runId: "run-review-0",
    outputReference: REFERENCE,
    artifactPaths: [REFERENCE],
    structuredOutput: STRUCTURED,
  };
}

/** The same host result with a caller-chosen structured payload. */
function structuredChildResult(structuredOutput: unknown): LaunchChildResult {
  return { ...hostChildResult(), structuredOutput };
}

test("the kernel hands the script the child's own output reference and artifact paths", async () => {
  const launch = programmableLaunch(() => ({ status: "fulfilled", result: hostChildResult() }));
  const result = await createSimulationKernel({
    script: `const review = await runs.run("review", { agent: "reviewer", task: "review", output: "/mnt/tmp/tmp/a552/A0/reports/review-round-0.md" });
return { outputReference: review.outputReference, artifactPaths: review.artifactPaths };`,
    launch: launch.launch,
  }).run();

  assert.equal(result.outcome, "completed", "the projection guard needs a completed run: " + JSON.stringify(result.error));
  assert.deepEqual(
    result.value,
    { outputReference: REFERENCE, artifactPaths: [REFERENCE] },
    "the launch projection must carry outputReference/artifactPaths unchanged: a script's report-binding criterion can only compare what the boundary let through",
  );
});

test("a child that reports no references fabricates none: artifactPaths stays empty and outputReference stays absent", async () => {
  const launch = programmableLaunch(() => ({ status: "fulfilled", result: { ok: true, output: "done" } }));
  const result = await createSimulationKernel({
    script: `const child = await runs.run("work", { agent: "worker", task: "do it" });
return { hasReference: Object.prototype.hasOwnProperty.call(child, "outputReference"), artifactPaths: child.artifactPaths };`,
    launch: launch.launch,
  }).run();

  assert.equal(result.outcome, "completed");
  assert.deepEqual(
    result.value,
    { hasReference: false, artifactPaths: [] },
    "an absent reference must stay absent: inventing a path here would be a fabricated receipt, and a preview default would silently pass every binding criterion",
  );
});

/**
 * pi-workflow-simulator#109: the same boundary also carries `structuredOutput`, the host's
 * parsed form of a child's declared `outputSchema` result. A workflow that migrated its
 * reviewer handoff to structured output routes on `result.structuredOutput.verdict`; a
 * boundary that drops the field makes every such script read `undefined`, so a clean PASS
 * falls into the "unparsed" branch (a false red) and "PASS plus blocker" can never be seen
 * at all (a false green). These three cases pin the direction that matters: the value
 * survives untouched when the child reports it, nothing is invented when it does not, and
 * a real script's routing actually depends on it.
 */
test("the kernel hands the script the child's structuredOutput unchanged", async () => {
  const launch = programmableLaunch(() => ({ status: "fulfilled", result: hostChildResult() }));
  const result = await createSimulationKernel({
    script: `const review = await runs.run("review", { agent: "reviewer", task: "review", output: "/mnt/tmp/tmp/a552/A0/reports/review-round-0.md" });
return { structuredOutput: review.structuredOutput };`,
    launch: launch.launch,
  }).run();

  assert.equal(result.outcome, "completed", "the projection guard needs a completed run: " + JSON.stringify(result.error));
  assert.deepEqual(
    result.value,
    { structuredOutput: STRUCTURED },
    "the launch projection must carry structuredOutput unchanged: a script's verdict route can only read what the boundary let through",
  );
});

test("a child that reports no structuredOutput leaves the field absent", async () => {
  const launch = programmableLaunch(() => ({ status: "fulfilled", result: { ok: true, output: "done" } }));
  const result = await createSimulationKernel({
    script: `const child = await runs.run("work", { agent: "worker", task: "do it" });
return { hasOwn: Object.prototype.hasOwnProperty.call(child, "structuredOutput"), observedType: typeof child.structuredOutput };`,
    launch: launch.launch,
  }).run();

  assert.equal(result.outcome, "completed");
  assert.deepEqual(
    result.value,
    { hasOwn: false, observedType: "undefined" },
    "an absent structuredOutput must stay absent: inventing a default would let a presence check pass on a child that reported nothing",
  );
});

test("a workflow script routes on result.structuredOutput.verdict", async () => {
  const route = async (structuredOutput: unknown) => {
    const launch = programmableLaunch((request) =>
      request.key === "review"
        ? { status: "fulfilled", result: structuredChildResult(structuredOutput) }
        : { status: "fulfilled", result: { ok: true, output: "fix applied" } },
    );
    const result = await createSimulationKernel({
      script: `const review = await runs.run("review", { agent: "reviewer", task: "review" });
const verdict = review.structuredOutput ? review.structuredOutput.verdict : "missing";
if (verdict === "PASS") {
  await runs.run("fix", { agent: "worker", task: "apply" });
  return { route: "clean-pass", verdict };
}
return { route: "blocked", verdict };`,
      launch: launch.launch,
    }).run();
    assert.equal(result.outcome, "completed", "the routing leg needs a completed run: " + JSON.stringify(result.error));
    return { value: result.value, keys: launch.keys() };
  };

  assert.deepEqual(
    await route({ ...STRUCTURED, verdict: "PASS" }),
    { value: { route: "clean-pass", verdict: "PASS" }, keys: ["review", "fix"] },
    "a PASS verdict must reach the script as PASS and route into the fix leg",
  );
  assert.deepEqual(
    await route({ ...STRUCTURED, verdict: "FAIL" }),
    { value: { route: "blocked", verdict: "FAIL" }, keys: ["review"] },
    "a non-PASS verdict must stay the child's own word: the projection may not rewrite it",
  );
});
