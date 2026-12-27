import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import piWorkflowSimulatorExtension from "../../src/extension/index.ts";
import type { SimulatorToolDefinition } from "../../src/extension/types.ts";
import { SIMULATION_OUTCOME_CATEGORIES } from "../../src/report/outcome.ts";
import { simulateTool } from "./extension-harness.ts";
import { makeExitLegs, type ExitLegFixture } from "../cli/json-legs.ts";

/**
 * The registration probe (pi-workflow-simulator#20 item 3).
 *
 * A type-level claim that "the tool is registered with exposure codemode" proves
 * nothing: the host reads a runtime object. So the factory is called with a fake
 * host, the registered definition is asserted field by field, and the handler is
 * actually executed against a real scenario on disk.
 */
interface Registered {
  readonly tools: SimulatorToolDefinition[];
}

function fakeHost(): Registered {
  const registered: Registered = { tools: [] };
  piWorkflowSimulatorExtension({
    registerTool(tool: SimulatorToolDefinition) {
      registered.tools.push(tool);
    },
  });
  return registered;
}

test("the factory registers exactly the two deferred tools", () => {
  // The extension's identity has one source of truth: the package manifest the host reads
  // before it ever calls the factory (pi-workflow-simulator#95 removed the second copy).
  const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { readonly name?: string };
  assert.equal(pkg.name, "pi-workflow-simulator");
  const { tools } = fakeHost();
  assert.deepEqual(
    tools.map((tool) => tool.name),
    ["simulate_workflow", "validate_workflow_scenario"],
    "one tool runs, one validates; nothing else is registered",
  );
  const tool = tools[0];
  assert.ok(tool);
  assert.equal(tool.name, "simulate_workflow");
  // pi-workflow-simulator#108 / pi-app-drawer#11: the two tools left the model's tool
  // list for good. "deferred" is the drawer's exposure: reachable from codemode scripts
  // and through the workflow-simulator App, never declared to the model on registration.
  assert.equal(tool.exposure, "deferred", "the drawer owns discovery, not the model's tool list");
  assert.equal(tool.namespace?.name, "pi-workflow-simulator");
  assert.deepEqual(tool.annotations, { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false });

  // The parameter schema is the wired contract: one *selector* (scenario XOR catalogId)
  // plus an optional pack case and cwd. Exclusivity cannot live in the schema (the
  // package pins a schema without oneOf/anyOf at the top level), so it is enforced by
  // readToolRequest and measured behaviourally below.
  const parameters = tool.parameters as { readonly required?: readonly string[]; readonly properties?: Record<string, unknown> };
  assert.deepEqual(parameters.required, [], "either selector satisfies the schema; the handler enforces exactly one");
  assert.deepEqual(Object.keys(parameters.properties ?? {}).sort(), ["case", "catalogId", "context", "scenario"]);
  assert.equal(tools[1]?.exposure, "deferred", "validate lives behind the same App, not the tool list");

  // The structured payload a Codemode script receives is declared, not implied.
  const output = tool.outputSchema as { readonly required?: readonly string[] };
  for (const field of ["outcomeCategory", "exitCode", "verdict", "expectationMatched", "failedChecks", "faultCodes", "checks", "calls", "artifacts", "message"]) {
    assert.ok((output.required ?? []).includes(field), `outputSchema must require ${field}`);
  }
});

test("the output schema is derived from the shared category and payload lists", () => {
  const [tool] = fakeHost().tools;
  assert.ok(tool);
  const output = tool.outputSchema as {
    readonly required?: readonly string[];
    readonly properties?: Readonly<Record<string, { readonly enum?: readonly string[] }>>;
  };
  // P1-2: the enum used to be a hand-written copy of the category list, which meant
  // a drift between the two was invisible until a host validated structuredContent.
  assert.deepEqual(
    [...(output.properties?.["outcomeCategory"]?.enum ?? [])],
    [...SIMULATION_OUTCOME_CATEGORIES],
    "the enum is the category list itself, in order and without extra members",
  );
  // The payload field list is the schema's own `required`, and the schema is closed: every
  // required field has a property and every property is required of the payload. Measured
  // without a second copy of the list (pi-workflow-simulator#95).
  assert.deepEqual(
    Object.keys(output.properties ?? {}).sort(),
    [...(output.required ?? [])].sort(),
    "every payload field has a schema and every schema belongs to a payload field",
  );
  assert.equal(
    [...(output.properties?.["outcomeCategory"]?.enum ?? [])].includes("usage-error"),
    true,
    "usage-error is advertised because both surfaces produce it (P2-1)",
  );
});

/**
 * The handler is executed through the same factory the extension registers, with
 * this fixture's own discovery environment injected: a probe that read the real
 * `~/.pi` would measure the machine instead of the code.
 */
function executableTool(legs: ExitLegFixture): SimulatorToolDefinition {
  return simulateTool({ env: {}, homeDir: legs.fixture.base.homeDir, packageRoot: legs.fixture.packageRoot });
}

/** The five exit-code legs, as JSON drafts (pi-workflow-simulator#68). */
function legPathOf(legs: ExitLegFixture, id: string): string {
  const leg = legs.legs.find((entry) => entry.id === id);
  if (leg === undefined) throw new Error("no leg " + id);
  return leg.scenarioPath;
}

test("the handler runs a real scenario and returns the judgement plus real paths", async () => {
  const fixture = makeExitLegs();
  try {
    const tool = executableTool(fixture);
    const result = await tool.execute(
      "call-1",
      { scenario: legPathOf(fixture, "exit-0"), context: { cwd: fixture.fixture.base.cwd } },
      undefined,
      undefined,
      undefined,
    );
    const structured = result.structuredContent as {
      readonly outcomeCategory: string;
      readonly exitCode: number;
      readonly verdict: string;
      readonly artifacts: { readonly reportPath: string; readonly tracePath: string; readonly summaryPath: string } | null;
    };
    assert.equal(structured.outcomeCategory, "expectation-matched");
    assert.equal(structured.exitCode, 0);
    assert.equal(structured.verdict, "PASS");
    assert.ok(structured.artifacts !== null);
    for (const path of [structured.artifacts.reportPath, structured.artifacts.tracePath, structured.artifacts.summaryPath]) {
      assert.equal(statSync(path).isFile(), true, `${path} must exist when it is returned`);
    }
    assert.equal(result.isError, false);
    assert.match(result.content[0]?.text ?? "", /expectation-matched/u);
    const identity = (result.structuredContent as { scenarioIdentity: { sourceKind: string } }).scenarioIdentity;
    assert.equal(identity.sourceKind, "draft", "the tool reports the same v2 identity the CLI does");
    // The details line carries the evidence pointer, not a second copy of it
    // (pi-workflow-simulator#116: details is the payload minus its diagnostics).
    assert.deepEqual(result.details["artifacts"], structured.artifacts, "the details line points at the same evidence");
  } finally {
    fixture.dispose();
  }
});

test("a malformed call is refused before anything runs", async () => {
  const fixture = makeExitLegs();
  try {
    const tool = executableTool(fixture);
    // Structural problems are a structured `usage-error` outcome (P2-1): the tool
    // advertises that category, so it must be able to return it, and `isError: true`
    // keeps the call a failure for the host. Nothing ran, so nothing was written.
    const structural: readonly unknown[] = [undefined, {}, { scenario: "" }, { scenario: "/abs/a.ts", context: "x" }, { scenario: "/abs/a.ts", context: { cwd: "rel" } }];
    for (const params of structural) {
      const result = await tool.execute("call-2", params, undefined, undefined, undefined);
      const body = result.structuredContent as {
        readonly outcomeCategory: string;
        readonly exitCode: number;
        readonly verdict: unknown;
        readonly scenarioIdentity: unknown;
        readonly artifacts: unknown;
      };
      assert.equal(body.outcomeCategory, "usage-error", JSON.stringify(params));
      assert.equal(body.exitCode, 2, JSON.stringify(params));
      assert.equal(body.verdict, null, JSON.stringify(params));
      assert.equal(body.scenarioIdentity, null, JSON.stringify(params));
      assert.equal(body.artifacts, null, JSON.stringify(params));
      assert.equal(result.isError, true, JSON.stringify(params));
      assert.match(result.content[0]?.text ?? "", /usage error \(exit 2\)/u, JSON.stringify(params));
    }
    assert.equal(existsSync(join(fixture.fixture.base.cwd, ".pi", "artifacts")), false, "a usage error writes no evidence directory");
    // Path problems are the resolver's and the format gate's, and both are a
    // preflight refusal (exit 2): no simulation started, so there is no verdict to
    // throw about. A `.ts` path is the retired-format refusal by name (#68).
    const root = fixture.fixture.root;
    for (const scenario of ["relative/scenario.ts", "pi-subagents", `${root}/missing.ts`]) {
      const result = await tool.execute("call-2b", { scenario, context: { cwd: fixture.fixture.base.cwd } }, undefined, undefined, undefined);
      const body = result.structuredContent as { readonly outcomeCategory: string; readonly exitCode: number; readonly artifacts: unknown };
      assert.equal(body.outcomeCategory, "preflight-refused", scenario);
      assert.equal(body.exitCode, 2, scenario);
      assert.equal(body.artifacts, null, scenario);
      assert.equal(result.isError, true, scenario);
    }
    const retired = await tool.execute(
      "call-2c",
      { scenario: legPathOf(fixture, "exit-2"), context: { cwd: fixture.fixture.base.cwd } },
      undefined,
      undefined,
      undefined,
    );
    const retiredBody = retired.structuredContent as { readonly outcomeCategory: string; readonly message: string };
    assert.equal(retiredBody.outcomeCategory, "preflight-refused");
    assert.match(retiredBody.message, /scenario\.unsupported-format/u, "a retired suffix is refused by name through the tool too");
  } finally {
    fixture.dispose();
  }
});

test("an UNSUPPORTED run is a successful tool call, a report failure is not", async () => {
  const supported = makeExitLegs();
  const blocked = makeExitLegs();
  try {
    const unsupported = await executableTool(supported).execute(
      "call-3",
      { scenario: legPathOf(supported, "exit-3"), context: { cwd: supported.fixture.base.cwd } },
      undefined,
      undefined,
      undefined,
    );
    const unsupportedBody = unsupported.structuredContent as { readonly exitCode: number; readonly verdict: string };
    assert.equal(unsupportedBody.exitCode, 3);
    assert.equal(unsupportedBody.verdict, "UNSUPPORTED");
    assert.equal(unsupported.isError, false, "a modelled refusal is not a tool failure");

    // A file where the artifacts root must be a directory: the write cannot land.
    blocked.fixture.base.writeRaw("work/project/.pi/artifacts", "not a directory\n");
    const failed = await executableTool(blocked).execute(
      "call-4",
      { scenario: legPathOf(blocked, "exit-0"), context: { cwd: blocked.fixture.base.cwd } },
      undefined,
      undefined,
      undefined,
    );
    const failedBody = failed.structuredContent as { readonly outcomeCategory: string; readonly exitCode: number; readonly artifacts: unknown };
    assert.equal(failedBody.outcomeCategory, "report-failed");
    assert.equal(failedBody.exitCode, 4);
    assert.equal(failedBody.artifacts, null, "no path may survive a failed write");
    assert.equal(failed.isError, true, "an unlanded report is a tool failure, not a PASS");
  } finally {
    supported.dispose();
    blocked.dispose();
  }
});
