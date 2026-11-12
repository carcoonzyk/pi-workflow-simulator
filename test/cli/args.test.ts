import test from "node:test";
import assert from "node:assert/strict";
import { USAGE_TEXT, parseCliArgs } from "../../src/cli/index.ts";

/**
 * CLI parsing (pi-workflow-simulator#20 item 2, extended by #53).
 *
 * Two rules are worth restating:
 *
 * - an omitted `--cwd` parses to `null`, never to `"."`. Falling back to the
 *   shell's directory is what makes agent discovery and therefore `agentsDigest`
 *   unreproducible;
 * - the file selection is either a positional scenario or `--catalog-id`, never
 *   both and never neither. A guess here would decide *which file* is simulated.
 */
test("the run command carries an absolute scenario and an optional cwd", () => {
  assert.deepEqual(parseCliArgs(["run", "/abs/scenario.ts"]), {
    kind: "run",
    scenarioPath: "/abs/scenario.ts",
    catalogId: null,
    caseName: null,
    cwd: null,
    json: false,
  });
  assert.deepEqual(parseCliArgs(["run", "/abs/scenario.ts", "--cwd", "/abs/project"]), {
    kind: "run",
    scenarioPath: "/abs/scenario.ts",
    catalogId: null,
    caseName: null,
    cwd: "/abs/project",
    json: false,
  });
  assert.deepEqual(parseCliArgs(["run", "/abs/scenario.ts", "--cwd=/abs/project", "--json"]), {
    kind: "run",
    scenarioPath: "/abs/scenario.ts",
    catalogId: null,
    caseName: null,
    cwd: "/abs/project",
    json: true,
  });
  // Flags before the positional are accepted too; order is not part of the grammar.
  assert.deepEqual(parseCliArgs(["run", "--json", "/abs/scenario.ts"]), {
    kind: "run",
    scenarioPath: "/abs/scenario.ts",
    catalogId: null,
    caseName: null,
    cwd: null,
    json: true,
  });
});

test("a catalogId selects the file instead of a positional scenario", () => {
  assert.deepEqual(parseCliArgs(["run", "--catalog-id", "workflow-closeout/lost-verdict"]), {
    kind: "run",
    scenarioPath: null,
    catalogId: "workflow-closeout/lost-verdict",
    caseName: null,
    cwd: null,
    json: false,
  });
  assert.deepEqual(parseCliArgs(["run", "--catalog-id=workflow-closeout/carrier-pack", "--case", "passing"]), {
    kind: "run",
    scenarioPath: null,
    catalogId: "workflow-closeout/carrier-pack",
    caseName: "passing",
    cwd: null,
    json: false,
  });
});

test("validate shares the selector grammar and its own command name", () => {
  assert.deepEqual(parseCliArgs(["validate", "/abs/scenario.json"]), {
    kind: "validate",
    scenarioPath: "/abs/scenario.json",
    catalogId: null,
    caseName: null,
    cwd: null,
    json: false,
  });
  assert.deepEqual(parseCliArgs(["validate", "--catalog-id", "a/b", "--json", "--cwd", "/abs/project"]), {
    kind: "validate",
    scenarioPath: null,
    catalogId: "a/b",
    caseName: null,
    cwd: "/abs/project",
    json: true,
  });
});

test("help is a first-class command", () => {
  for (const argv of [["--help"], ["-h"], ["help"]]) {
    assert.deepEqual(parseCliArgs(argv), { kind: "help" }, argv.join(" "));
  }
  // pi-workflow-simulator#66 A1: the usage block is the first thing a caller reads, so
  // it has to state the rule the dispatch actually enforces - the two JSON suffixes are
  // the only inputs, every other suffix is a named exit-2 refusal. A usage line that
  // still advertises the retired module path is a documented path the product does not
  // have, which is exactly the drift this assertion pins.
  assert.match(USAGE_TEXT, /pi-workflow-simulator run <absolute \.scenario\.json\|\.pack\.json>/u);
  assert.match(USAGE_TEXT, /pi-workflow-simulator validate <absolute \.scenario\.json\|\.pack\.json>/u);
  assert.match(USAGE_TEXT, /--catalog-id/u);
  assert.match(USAGE_TEXT, /--case/u);
  assert.match(USAGE_TEXT, /scenario\.unsupported-format/u, "the usage block must name the refusal a non-JSON suffix gets");
  assert.equal(USAGE_TEXT.includes("legacy module path"), false, "the retired module path must not be advertised as a usable input");
  assert.equal(
    USAGE_TEXT.split("\n").some((line) => /<absolute-scenario\.ts>/u.test(line)),
    false,
    "no usage line may present a .ts scenario as an input",
  );
});

test("every malformed command line is a named usage error, never a silent run", () => {
  const cases: readonly (readonly string[])[] = [
    [],
    ["simulate", "/abs/scenario.ts"],
    ["run"],
    ["validate"],
    ["run", "/abs/a.ts", "/abs/b.ts"],
    ["run", "/abs/scenario.ts", "--cwd"],
    ["run", "/abs/scenario.ts", "--cwd", "/a", "--cwd", "/b"],
    ["run", "/abs/scenario.ts", "--unsafe-skip-validation"],
    ["run", "/abs/scenario.ts", "--cwd="],
    ["run", "/abs/scenario.ts", "--catalog-id", "a/b"],
    ["run", "--catalog-id", "a/b", "--catalog-id", "c/d"],
    ["run", "--catalog-id", "a/b", "--case", "x", "--case", "y"],
    ["run", "--catalog-id"],
    ["run", "--case", "x"],
  ];
  for (const argv of cases) {
    const parsed = parseCliArgs(argv);
    assert.equal(parsed.kind, "usage-error", argv.join(" "));
    if (parsed.kind === "usage-error") assert.ok(parsed.message.length > 0);
  }
});

test("a --catalog-id with a --json flag still parses as one command", () => {
  assert.deepEqual(parseCliArgs(["run", "--json", "--catalog-id", "a/b"]), {
    kind: "run",
    scenarioPath: null,
    catalogId: "a/b",
    caseName: null,
    cwd: null,
    json: true,
  });
});
