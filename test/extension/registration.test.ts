import test from "node:test";
import assert from "node:assert/strict";
import { statSync } from "node:fs";
import piWorkflowSimulatorExtension, {
  EXTENSION_NAME,
  SIMULATE_WORKFLOW_TOOL_NAME,
  createSimulateWorkflowTool,
  type SimulatorToolDefinition,
} from "../../src/extension/index.ts";
import { DEMO_PASS_SCENARIO, DEMO_UNSUPPORTED_SCENARIO, makeDeliveryFixture } from "../cli/fixtures/index.ts";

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

test("the factory registers exactly simulate_workflow with exposure codemode", () => {
  assert.equal(EXTENSION_NAME, "pi-workflow-simulator");
  const { tools } = fakeHost();
  assert.equal(tools.length, 1);
  const [tool] = tools;
  assert.ok(tool);
  assert.equal(tool.name, SIMULATE_WORKFLOW_TOOL_NAME);
  assert.equal(tool.name, "simulate_workflow");
  assert.equal(tool.exposure, "codemode", "on-demand discovery, not a resident model tool");
  assert.equal(tool.namespace?.name, "pi-workflow-simulator");
  assert.deepEqual(tool.annotations, { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false });

  // The parameter schema is the wired contract: one absolute scenario path, optional cwd.
  const parameters = tool.parameters as { readonly required?: readonly string[]; readonly properties?: Record<string, unknown> };
  assert.deepEqual(parameters.required, ["scenario"]);
  assert.deepEqual(Object.keys(parameters.properties ?? {}).sort(), ["context", "scenario"]);

  // The structured payload a Codemode script receives is declared, not implied.
  const output = tool.outputSchema as { readonly required?: readonly string[] };
  for (const field of ["outcomeCategory", "exitCode", "verdict", "expectationMatched", "failedChecks", "faultCodes", "checks", "calls", "artifacts", "message"]) {
    assert.ok((output.required ?? []).includes(field), `outputSchema must require ${field}`);
  }
});

/**
 * The handler is executed through the same factory the extension registers, with
 * this fixture's own discovery environment injected: a probe that read the real
 * `~/.pi` would measure the machine instead of the code.
 */
function executableTool(fixture: ReturnType<typeof makeDeliveryFixture>): SimulatorToolDefinition {
  return createSimulateWorkflowTool({ env: fixture.env, homeDir: fixture.homeDir });
}

test("the handler runs a real scenario and returns the judgement plus real paths", async () => {
  const fixture = makeDeliveryFixture();
  try {
    const tool = executableTool(fixture);
    const result = await tool.execute("call-1", { scenario: DEMO_PASS_SCENARIO, context: { cwd: fixture.cwd } }, undefined, undefined, undefined);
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
    assert.equal(result.details["reportPath"], structured.artifacts.reportPath);
  } finally {
    fixture.dispose();
  }
});

test("a malformed call is refused before anything runs", async () => {
  const fixture = makeDeliveryFixture();
  try {
    const tool = executableTool(fixture);
    // Structural problems are thrown: the host turns a throw into a failed call.
    const structural: readonly unknown[] = [undefined, {}, { scenario: "" }, { scenario: "/abs/a.ts", context: "x" }, { scenario: "/abs/a.ts", context: { cwd: "rel" } }];
    for (const params of structural) {
      await assert.rejects(tool.execute("call-2", params, undefined, undefined, undefined), /scenario|context/u, JSON.stringify(params));
    }
    // Path problems are the loader's, and they are a preflight refusal (exit 2):
    // no simulation started, so there is no verdict to throw about.
    for (const scenario of ["relative/scenario.ts", "pi-subagents", `${fixture.root}/missing.ts`]) {
      const result = await tool.execute("call-2b", { scenario, context: { cwd: fixture.cwd } }, undefined, undefined, undefined);
      const body = result.structuredContent as { readonly outcomeCategory: string; readonly exitCode: number; readonly artifacts: unknown };
      assert.equal(body.outcomeCategory, "preflight-refused", scenario);
      assert.equal(body.exitCode, 2, scenario);
      assert.equal(body.artifacts, null, scenario);
      assert.equal(result.isError, true, scenario);
    }
  } finally {
    fixture.dispose();
  }
});

test("an UNSUPPORTED run is a successful tool call, a report failure is not", async () => {
  const supported = makeDeliveryFixture();
  const blocked = makeDeliveryFixture();
  try {
    const unsupported = await executableTool(supported).execute(
      "call-3",
      { scenario: DEMO_UNSUPPORTED_SCENARIO, context: { cwd: supported.cwd } },
      undefined,
      undefined,
      undefined,
    );
    const unsupportedBody = unsupported.structuredContent as { readonly exitCode: number; readonly verdict: string };
    assert.equal(unsupportedBody.exitCode, 3);
    assert.equal(unsupportedBody.verdict, "UNSUPPORTED");
    assert.equal(unsupported.isError, false, "a modelled refusal is not a tool failure");

    blocked.blockArtifactsInside(blocked.cwd);
    const failed = await executableTool(blocked).execute(
      "call-4",
      { scenario: DEMO_PASS_SCENARIO, context: { cwd: blocked.cwd } },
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
