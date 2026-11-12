import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { compareRuns, formatSummary, summarize, type GateSummary } from "../../scripts/gate-repeat-summary.ts";

/**
 * `npm run gate:repeat` has to be a measurement, not a ritual
 * (pi-workflow-simulator#70 invariant 1; ticket #66 item B3).
 *
 * Reading two gate logs and deciding "same" is exactly the judgement the flake defeated,
 * so the decision lives in `scripts/gate-repeat-summary.mjs` and is pinned here:
 *
 * - the counts are parsed from both reporters Node can print, and a missing count stays
 *   `null` instead of becoming zero;
 * - any drift in exit code or count is one named mismatch;
 * - an unmeasurable run (no counts) is a mismatch, because "I could not read it" and
 *   "it agreed" are different facts and only one of them is safe to believe;
 * - the npm script really points at the file that exists.
 */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

const SUMMARY: GateSummary = { tests: 979, pass: 979, fail: 0 };
const run = (index: number, status: number | null, summary: GateSummary = SUMMARY) => ({ index, status, summary });

test("the counts come from the log, and a missing count is reported as missing", () => {
  // Node's spec reporter (what the gate prints) and the tap reporter both work.
  assert.deepEqual(summarize("ℹ tests 979\nℹ pass 979\nℹ fail 0\n"), SUMMARY);
  assert.deepEqual(summarize("# tests 12\n# pass 11\n# fail 1\n"), { tests: 12, pass: 11, fail: 1 });
  // One gate prints the unit suite and then the toolkit suite; the last summary wins,
  // which is the one a reader of the log would quote.
  assert.deepEqual(summarize("ℹ tests 3\nℹ pass 3\nℹ fail 0\nℹ tests 1\nℹ pass 1\nℹ fail 0\n"), { tests: 1, pass: 1, fail: 0 });
  // vitest's line is the fallback when no node:test summary was printed at all.
  assert.deepEqual(summarize("Tests  1 failed | 4 passed\n"), { tests: 5, pass: 4, fail: 1 });
  // Nothing readable is `null`, never zero.
  assert.deepEqual(summarize("build failed\n"), { tests: null, pass: null, fail: null });
  assert.match(formatSummary({ tests: null, pass: null, fail: null }), /tests \? \/ pass \? \/ fail \?/u);
  assert.match(formatSummary(SUMMARY), /tests 979 \/ pass 979 \/ fail 0/u);
});

test("identical runs agree, and every kind of drift is named", () => {
  assert.deepEqual(compareRuns([run(1, 0), run(2, 0), run(3, 0)]), { ok: true, mismatch: null });

  const exitDrift = compareRuns([run(1, 0), run(2, 1)]);
  assert.equal(exitDrift.ok, false, "an exit-code drift must not compare equal");
  assert.match(String(exitDrift.mismatch), /run 2 exited 1 but run 1 exited 0/u);

  const countDrift = compareRuns([run(1, 0), run(2, 0, { tests: 979, pass: 978, fail: 1 })]);
  assert.equal(countDrift.ok, false, "a count drift with the same exit code must not compare equal");
  assert.match(String(countDrift.mismatch), /run 2 reported pass 978, fail 1; run 1 reported pass 979, fail 0/u);

  const unmeasurable = compareRuns([run(1, 0, { tests: null, pass: null, fail: null }), run(2, 0)]);
  assert.equal(unmeasurable.ok, false, "an unmeasurable first run must not compare equal");
  assert.match(String(unmeasurable.mismatch), /printed no test counts/u);

  // A repeat of a red gate says nothing about determinism: the first run has to be green.
  const redFirst = compareRuns([run(1, 1), run(2, 1)]);
  assert.equal(redFirst.ok, false);
  assert.match(String(redFirst.mismatch), /a repeat of a red gate proves nothing/u);

  const tooFew = compareRuns([run(1, 0)]);
  assert.equal(tooFew.ok, false);
  assert.match(String(tooFew.mismatch), /at least two runs/u);
});

test("the gate:repeat script is wired, and the wiring points at a real file", () => {
  const manifest = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { scripts?: Record<string, string> };
  const script = manifest.scripts?.["gate:repeat"];
  assert.equal(typeof script, "string", "package.json must expose gate:repeat");
  assert.match(String(script), /node scripts\/gate-repeat\.mjs/u, "the script must run the repeat runner");
  for (const file of ["scripts/gate-repeat.mjs", "scripts/gate-repeat-summary.ts"]) {
    assert.equal(existsSync(join(ROOT, file)), true, file + " is named by the npm script and must exist");
  }
  // The runner itself must refuse a bad count rather than silently defaulting: a repeat
  // that quietly ran once would be indistinguishable from a green one.
  const runner = readFileSync(join(ROOT, "scripts/gate-repeat.mjs"), "utf8");
  assert.match(runner, /process\.exitCode = 2/u, "a usage error must exit 2, not run anyway");
  assert.match(runner, /compareRuns/u, "the runner must decide with the guarded comparison");
});
