/**
 * R8's prompt elements and cap, rerun over the **published** target and checks
 * (ticket #63, review round 2 blocker B1: the retired R8 suite's mutation evidence).
 *
 * The retired test hand-wrote four mutations of the bounded target and asserted that
 * each one reds the named check - the standing fact under it is "the four prompt
 * elements are required by the published check and are really in the published
 * target". That is rebuilt here without a shadow fixture: the checks come from
 * `bounded-review.pack.json`, the bytes from `targets/bounded-review.js`, and the
 * mutation is applied to a copy in memory (the committed asset never moves).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { compileJsonChecks } from "../../src/scenario/compile/checks.ts";
import { faultCodes, scenarioHarness } from "./fixtures.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const PACK = "scenarios/catalog/review-loop-budget/bounded-review.pack.json";
const TARGET = "scenarios/catalog/review-loop-budget/targets/bounded-review.js";
const PROMPT_CHECK = "review-prompt-carries-executable-budget";

interface Case {
  readonly name: string;
  readonly results: readonly unknown[];
  readonly checks: readonly { readonly name: string; readonly predicate: string; readonly with?: Record<string, unknown> }[];
  readonly expect?: unknown;
}

const pack = JSON.parse(readFileSync(join(ROOT, PACK), "utf8")) as {
  readonly args: Record<string, unknown>;
  readonly cases: readonly Case[];
};
const script = readFileSync(join(ROOT, TARGET), "utf8");

function caseNamed(name: string): Case {
  const found = pack.cases.find((entry) => entry.name === name);
  assert.ok(found !== undefined, PACK + " no longer publishes the case " + name);
  return found;
}

/** Compiles a published case's checks and runs them over these bytes. */
async function runOver(bytes: string, name: string, resultsFrom: string | null = null) {
  const entry = caseNamed(name);
  const table = resultsFrom === null ? entry.results : caseNamed(resultsFrom).results;
  const compiled = compileJsonChecks(entry.checks);
  if (!compiled.ok) assert.fail(PACK + " / " + name + " no longer compiles: " + JSON.stringify(compiled.issues).slice(0, 600));
  const harness = scenarioHarness();
  try {
    return await harness.run({
      script: bytes,
      args: { ...pack.args },
      results: table as never,
      checks: compiled.compiled.checks,
      ...(entry.expect === undefined ? {} : { expect: entry.expect as never }),
    });
  } finally {
    harness.dispose();
  }
}

function failed(run: { readonly checks: readonly { readonly name: string; readonly status: string }[] }): readonly string[] {
  return run.checks.filter((check) => check.status !== "passed").map((check) => check.name);
}

/** The four elements #19 names, each with a token its own red message must carry. */
const ELEMENTS = [
  { id: "commit-existence", anchor: "git cat-file -e <commit>", token: /git cat-file -e/u },
  { id: "command-cap", anchor: "最多 2 次", token: /最多/u },
  { id: "verdict-at-deadline", anchor: "到点必判", token: /到点必判/u },
  { id: "lie-slot", anchor: "LIE: <声称做了但没做；与 DEVIATION 分开>", token: /LIE:/u },
] as const;

test("dropping any one prompt element reds the published prompt check and names that element", async () => {
  for (const element of ELEMENTS) {
    assert.ok(script.includes(element.anchor), TARGET + " no longer carries the " + element.id + " anchor: " + element.anchor);
    const mutated = script.split(element.anchor).join("（已删除）");
    assert.notEqual(mutated, script, "the mutation must change the bytes");
    const run = await runOver(mutated, "fix-bounded-rounds-exhausted");
    assert.deepEqual(failed(run), [PROMPT_CHECK], element.id + ": only the prompt check may red");
    const message = run.checks.find((check) => check.name === PROMPT_CHECK)?.message ?? "";
    assert.match(message, element.token, element.id + ": the red message must name the element it is missing");
  }
});

test("removing the cap turns the bounded target into the unbounded form again", async () => {
  const anchor = "for (let round = 1; round <= MAX; round += 1) {";
  assert.ok(script.includes(anchor), TARGET + " no longer carries its cap loop");
  const run = await runOver(script.split(anchor).join("for (let round = 1; ; round += 1) {"), "fix-bounded-rounds-exhausted");
  assert.equal(run.verdict, "SIMULATION_ERROR", "without its cap the target cannot produce a verdict");
  assert.deepEqual(faultCodes(run), ["unknown-call"], "the cap is what keeps the run inside the described world");
});

test("a loop that never short-circuits reds the published one-round pass control", async () => {
  const anchor = '	if (passed) return { ok: true, verdict: "PASS", rounds: rounds.length, round: round, evidence: rounds };';
  assert.ok(script.includes(anchor), TARGET + " no longer carries the pass short-circuit");
  // The pass control's assertions run over the *fix* case's three-round FAIL table:
  // a loop that never short-circuits keeps spending rounds, so every facet of
  // "a PASS costs one round" is wrong - and nothing else may be.
  const run = await runOver(
    script.split(anchor).join('	if (false && passed) return { ok: true, verdict: "PASS", rounds: rounds.length, round: round, evidence: rounds };'),
    "control-pass-first-round",
    "fix-bounded-rounds-exhausted",
  );
  // Exact-name granularity (the retired test asserted one exact name; the catalog
  // decomposes that check into four facets, so the exact set of four is the same
  // claim). A *subset* is not enough: a facet that stops biting would be invisible.
  assert.deepEqual(
    [...failed(run)].sort(),
    [
      "pass-only-costs-one-round/ok",
      "pass-only-costs-one-round/rounds",
      "pass-only-costs-one-round/sequence",
      "pass-only-costs-one-round/verdict",
    ],
    "a first-round PASS must stop the loop: every facet of the published control reds, and nothing else does",
  );
});

test("the committed R8 targets are untouched by these mutation runs", () => {
  assert.equal(createHash("sha256").update(readFileSync(join(ROOT, TARGET))).digest("hex"), "848419a047727890252fd3d97fdce598147acee44ed5f3fd71bef0d8d7a662d0");
  assert.equal(script, readFileSync(join(ROOT, TARGET), "utf8"), "the script used above is the committed bytes");
});
