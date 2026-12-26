import test from "node:test";
import assert from "node:assert/strict";
import type { CheckContext } from "../../src/contracts/scenario.ts";
import { scenarioHarness } from "./fixtures.ts";

/**
 * The `Output saved to:` trailer at the scenario layer (pi-workflow-simulator#33 case 2).
 *
 * The real host saves the result of an output-bound agent to a file and appends one line
 * to the returned string. A victim whose machine block must be the *last* thing in the
 * string is green in a simulator that never appends the line and UNPARSED on the real
 * machine - the second half of the #33 accident. These legs pin the reproduction, the
 * repair, and the half of the repair that must not over-reach (prose written by the script).
 */

const BLOCK = "preflight complete\n=== END REVIEW ===";
const BINDING = "/absolute/project/.pi/agent/sessions/out/review.md";

/** The victim: the machine block must be the last thing the string carries. */
const END_ANCHORED_SCRIPT = [
  `const review = await runs.run("review", { agent: "worker", task: "review", output: "${BINDING}" });`,
  'return review.output.endsWith("=== END REVIEW ===") ? "PASS" : "UNPARSED";',
].join("\n");

/** The repair: remove the host tail, then the end-anchored check is sound again. */
const STRIPPED_SCRIPT = [
  `const review = await runs.run("review", { agent: "worker", task: "review", output: "${BINDING}" });`,
  'const body = review.output.replace(/\\n\\nOutput saved to: .+ \\(\\d+\\.\\d KB, \\d+ lines\\)\\. Read this file if needed\\.$/, "");',
  'return body.endsWith("=== END REVIEW ===") ? "PASS" : "UNPARSED";',
].join("\n");

/**
 * The child's returned output is exactly `body` plus one host tail.
 *
 * The kernel's tail helpers are internal (pi-workflow-simulator#95), so the assertion is
 * made on the string a scenario actually sees: the script's own bytes are handed over
 * unchanged, and the only addition is a single `Output saved to:` line at the very end.
 * That is the same fact `strip(output) === body` stated without re-implementing the strip.
 */
function assertHostTail(output: string, body: string): void {
  assert.equal(output.slice(0, body.length), body, "the body the script wrote is handed over byte for byte");
  assert.match(
    output.slice(body.length),
    /^\n\nOutput saved to: .+ \(\d+\.\d KB, \d+ lines\)\. Read this file if needed\.$/u,
    "exactly one host tail follows it: " + JSON.stringify(output.slice(body.length)),
  );
}

function reviewOutput(context: CheckContext): string {
  const call = context.calls[0];
  assert.ok(call !== undefined, "the review launch must exist");
  const result = call.result;
  assert.ok(typeof result === "object" && result !== null && !Array.isArray(result), "a fulfilled call carries a child result");
  const output = (result as { readonly output?: unknown }).output;
  assert.equal(typeof output, "string");
  return output as string;
}

test("a review that carries the host trailer fails an end-anchored criterion, exactly like the real machine", async () => {
  const harness = scenarioHarness();
  try {
    const result = await harness.run({
      script: END_ANCHORED_SCRIPT,
      results: [{ when: { key: "review" }, return: { ok: true, output: BLOCK } }],
      checks: {
        "the-trailer-is-what-breaks-the-criterion": (context) => {
          assert.equal(context.result.value, "UNPARSED", "the host line, not the workflow, is what made the block not-last");
        },
        "the-trailer-is-on-the-return-of-the-child": (context) => {
          assert.match(reviewOutput(context), /\n\nOutput saved to: .+ \(\d+\.\d KB, \d+ lines\)\. Read this file if needed\.$/u);
        },
        "stripping-the-host-tail-recovers-the-body": (context) => {
          assertHostTail(reviewOutput(context), BLOCK);
        },
      },
      expect: { verdict: "PASS" },
    });

    assert.equal(result.execution.outcome, "completed");
    assert.deepEqual(result.faults, []);
    assert.equal(result.verdict, "PASS");
    assert.deepEqual(result.checks.map((check) => check.status), ["passed", "passed", "passed"]);
  } finally {
    harness.dispose();
  }
});

test("the repaired parser passes: the criterion stops depending on the block being the raw string end", async () => {
  const harness = scenarioHarness();
  try {
    const result = await harness.run({
      script: STRIPPED_SCRIPT,
      results: [{ when: { key: "review" }, return: { ok: true, output: BLOCK } }],
      checks: {
        "the-repaired-criterion-passes": (context) => {
          assert.equal(context.result.value, "PASS");
        },
        "the-tail-was-really-there-to-strip": (context) => {
          assert.notEqual(reviewOutput(context), BLOCK, "a pass that never saw the trailer would prove nothing");
          assertHostTail(reviewOutput(context), BLOCK);
        },
      },
      expect: { verdict: "PASS" },
    });
    assert.equal(result.verdict, "PASS");
    assert.deepEqual(result.faults, []);
  } finally {
    harness.dispose();
  }
});

test("same-shape prose written by the script is left alone: only the host tail is stripped", async () => {
  // The script writes the words itself, mid-body, with the block still last. The host tail
  // is appended after it; the repair must remove the host tail and nothing else.
  const prose = "Output saved to: /notes/review.md (9.9 KB, 4096 lines). Read this file if needed.\npreflight complete\n=== END REVIEW ===";
  const harness = scenarioHarness();
  try {
    const result = await harness.run({
      script: STRIPPED_SCRIPT,
      results: [{ when: { key: "review" }, return: { ok: true, output: prose } }],
      checks: {
        "the-prose-survives-the-strip": (context) => {
          assertHostTail(reviewOutput(context), prose);
          assert.equal(context.result.value, "PASS");
        },
      },
      expect: { verdict: "PASS" },
    });
    assert.equal(result.verdict, "PASS");
  } finally {
    harness.dispose();
  }
});
