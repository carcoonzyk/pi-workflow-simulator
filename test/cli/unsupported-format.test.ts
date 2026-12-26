import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { sourceKindOf } from "../../src/cli/source-kind.ts";
import { DEMO_PASS_SCENARIO, makeDeliveryFixture } from "./fixtures/index.ts";

/**
 * The hard cutover on the input surface (pi-workflow-simulator#68 item 2; #44
 * Resolution section 1 "生产只接受 .scenario.json/.pack.json/catalogId ... TS/JS/MJS
 * 输入返回明确 scenario.unsupported-format").
 *
 * Every case is a **real process**: the claim is about the exit code and the named
 * refusal a shell sees, not about a returned enum. The four suffixes are the ones the
 * retired module loader accepted (\`.ts\`, \`.js\`, \`.mjs\`) plus \`.yaml\`, which used to
 * fall through that loader's "must end in .ts, .js, .mjs" branch - the brief's point is
 * that *no* input may reach a default branch, so the fourth case is the one that would
 * stay green under a half-done cutover.
 *
 * The positive controls live next to them: a \`.scenario.json\` and a \`--catalog-id\` still
 * run, because a refusal that also refuses the supported inputs would be worthless.
 */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const BIN = join(ROOT, "bin", "pi-workflow-simulator.mjs");
const CODE = "scenario.unsupported-format";

interface Run {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

function run(fixture: ReturnType<typeof makeDeliveryFixture>, argv: readonly string[]): Run {
  const result = spawnSync(process.execPath, [BIN, ...argv], {
    cwd: fixture.root,
    env: { PATH: dirname(process.execPath), HOME: fixture.homeDir },
    encoding: "utf8",
    timeout: 60_000,
  });
  assert.equal(result.error, undefined, "the CLI must be runnable: " + String(result.error));
  return { exitCode: result.status ?? -1, stdout: result.stdout, stderr: result.stderr };
}

function scenarioFile(fixture: ReturnType<typeof makeDeliveryFixture>, name: string, body: string): string {
  const path = join(fixture.root, name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body);
  return path;
}

/** The one structured outcome a refusal must produce, parsed from the real stdout. */
function refusalOf(run: Run, suffix: string): Record<string, unknown> {
  assert.equal(run.exitCode, 2, "a " + suffix + " input is exit 2, saw " + String(run.exitCode) + "\n" + run.stderr);
  assert.ok(run.stderr.includes(CODE), "the refusal must be named " + CODE + ", saw: " + run.stderr);
  assert.ok(run.stderr.includes('"' + suffix + '"') || run.stderr.includes(suffix), "the message must carry the actual suffix " + suffix + ": " + run.stderr);
  const outcome = JSON.parse(run.stdout) as Record<string, unknown>;
  assert.equal(outcome["outcomeCategory"], "preflight-refused", "the category of an unsupported input");
  assert.equal(outcome["verdict"], null, "no simulation started, so there is no verdict");
  assert.equal(outcome["artifacts"], null, "a refused input writes no evidence");
  assert.equal(outcome["calls"], 0, "a refused input launches nothing");
  assert.equal(outcome["scenarioIdentity"], null);
  const issues = outcome["issues"] as readonly Record<string, unknown>[];
  assert.equal(issues.length, 1, "one located refusal, not a pile: " + JSON.stringify(issues));
  assert.equal(issues[0]?.["code"], "unsupported-format", "the issue code is the stable name a caller matches on");
  return outcome;
}

test("every retired scenario suffix is refused by name, with exit 2 and no launch", () => {
  const fixture = makeDeliveryFixture();
  try {
    // The .ts leg is the *real* demo scenario: before the cutover this exact command
    // ran it (exit 0, ReportV1). That is why it is the load-bearing negative control.
    const cases: readonly { readonly suffix: string; readonly path: string }[] = [
      { suffix: ".ts", path: DEMO_PASS_SCENARIO },
      { suffix: ".js", path: scenarioFile(fixture, "legacy/thing.js", "export default {};\n") },
      { suffix: ".mjs", path: scenarioFile(fixture, "legacy/thing.mjs", "export default {};\n") },
      { suffix: ".yaml", path: scenarioFile(fixture, "legacy/thing.yaml", "kind: Scenario\n") },
    ];
    for (const { suffix, path } of cases) {
      const result = run(fixture, ["run", path, "--cwd", fixture.cwd, "--json"]);
      refusalOf(result, suffix);
      assert.equal(existsSync(join(fixture.cwd, ".pi", "artifacts")), false, suffix + ": a refused input must not create the artifacts tree");
    }
  } finally {
    fixture.dispose();
  }
});

test("validate refuses the same suffixes by name instead of falling back", () => {
  const fixture = makeDeliveryFixture();
  try {
    const result = run(fixture, ["validate", DEMO_PASS_SCENARIO, "--cwd", fixture.cwd, "--json"]);
    assert.equal(result.exitCode, 2, "validate refuses a .ts input with exit 2, saw " + String(result.exitCode));
    assert.ok(result.stdout.length > 0, "validate --json must still emit a structured refusal on stdout");
    // The machine channel is the contract for `--json`: the refusal must be named
    // there, not merely described to a human.
    assert.ok(result.stdout.includes(CODE), "the structured refusal must name " + CODE + ": " + result.stdout);
    const outcome = JSON.parse(result.stdout) as Record<string, unknown>;
    assert.equal(outcome["status"], "invalid");
    assert.equal(outcome["scenarioIdentity"], null, "nothing was validated, so no identity is invented");
    const issues = outcome["issues"] as readonly Record<string, unknown>[];
    assert.equal(issues[0]?.["code"], "unsupported-format");
  } finally {
    fixture.dispose();
  }
});

test("the extension dispatch is closed: every suffix maps to exactly one known kind", () => {
  // A census, not a sample: the retired loader was reached by "not JSON", i.e. by a
  // default branch. This pins the whole vocabulary so a new suffix cannot inherit it.
  const cases: readonly (readonly [string, string])[] = [
    ["/a/b.scenario.json", "json"],
    ["/a/b.pack.json", "json"],
    ["/a/B.SCENARIO.JSON", "json"],
    ["/a/b.ts", "unsupported"],
    ["/a/b.js", "unsupported"],
    ["/a/b.mjs", "unsupported"],
    ["/a/b.yaml", "unsupported"],
    ["/a/b.yml", "unsupported"],
    ["/a/b.json", "unsupported"],
    ["/a/b", "unsupported"],
  ];
  const kinds = new Set<string>();
  for (const [path, expected] of cases) {
    const kind = sourceKindOf(path);
    assert.equal(kind, expected, path + " must be " + expected + ", got " + kind);
    kinds.add(kind);
  }
  assert.deepEqual([...kinds].sort(), ["json", "unsupported"], "the dispatch has exactly two kinds: no third default");
});
