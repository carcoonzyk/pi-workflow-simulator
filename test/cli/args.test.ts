import test from "node:test";
import assert from "node:assert/strict";
import { USAGE_TEXT, parseCliArgs } from "../../src/cli/index.ts";

/**
 * CLI parsing (pi-workflow-simulator#20 item 2).
 *
 * The one rule worth restating: an omitted `--cwd` parses to `null`, never to `"."`.
 * Falling back to the shell's directory is what makes agent discovery and therefore
 * `agentsDigest` unreproducible (design #7 section 2).
 */
test("the run command carries an absolute scenario and an optional cwd", () => {
  assert.deepEqual(parseCliArgs(["run", "/abs/scenario.ts"]), { kind: "run", scenarioPath: "/abs/scenario.ts", cwd: null, json: false });
  assert.deepEqual(parseCliArgs(["run", "/abs/scenario.ts", "--cwd", "/abs/project"]), {
    kind: "run",
    scenarioPath: "/abs/scenario.ts",
    cwd: "/abs/project",
    json: false,
  });
  assert.deepEqual(parseCliArgs(["run", "/abs/scenario.ts", "--cwd=/abs/project", "--json"]), {
    kind: "run",
    scenarioPath: "/abs/scenario.ts",
    cwd: "/abs/project",
    json: true,
  });
  // Flags before the positional are accepted too; order is not part of the grammar.
  assert.deepEqual(parseCliArgs(["run", "--json", "/abs/scenario.ts"]), { kind: "run", scenarioPath: "/abs/scenario.ts", cwd: null, json: true });
});

test("help is a first-class command", () => {
  for (const argv of [[], ["--help"], ["-h"], ["help"]]) {
    if (argv.length === 0) continue;
    assert.deepEqual(parseCliArgs(argv), { kind: "help" }, argv.join(" "));
  }
  assert.match(USAGE_TEXT, /pi-workflow-simulator run <absolute-scenario\.ts>/u);
});

test("every malformed command line is a named usage error, never a silent run", () => {
  const cases: readonly (readonly string[])[] = [
    [],
    ["simulate", "/abs/scenario.ts"],
    ["run"],
    ["run", "/abs/a.ts", "/abs/b.ts"],
    ["run", "/abs/scenario.ts", "--cwd"],
    ["run", "/abs/scenario.ts", "--cwd", "/a", "--cwd", "/b"],
    ["run", "/abs/scenario.ts", "--unsafe-skip-validation"],
    ["run", "/abs/scenario.ts", "--cwd="],
  ];
  for (const argv of cases) {
    const parsed = parseCliArgs(argv);
    assert.equal(parsed.kind, "usage-error", argv.join(" "));
    if (parsed.kind === "usage-error") assert.ok(parsed.message.length > 0);
  }
});
