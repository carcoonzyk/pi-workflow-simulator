import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import test from "node:test";
import piWorkflowSimulatorExtension from "../../src/extension/index.ts";
import type { SimulatorToolDefinition } from "../../src/extension/types.ts";

interface PackageManifest {
  readonly main: string;
  readonly files: readonly string[];
  readonly exports: Readonly<Record<string, string>>;
  readonly pi: { readonly extensions: readonly string[] };
}

const builtEntry = pathToFileURL("/mnt/tmp/pi-workflow-simulator-missing-dist-20261110/index.js");

test("a missing built entry cannot be mistaken for a source-only package", async () => {
  // A fixed, intentionally absent path: never rename a shared build artifact.
  assert.equal(existsSync(builtEntry), false, "the negative-control fixture must not exist");
  await assert.rejects(import(builtEntry.href + "?missing-build"), { code: "ERR_MODULE_NOT_FOUND" });
});

test("the built package loads the real simulator and preserves its public contracts", async () => {
  const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as PackageManifest;
  assert.equal(pkg.pi.extensions[0], "./dist");
  assert.equal(pkg.exports["."], "./dist/index.js");
  assert.equal(pkg.main, pkg.exports["."], "main cannot drift from the real built entry");
  assert.equal(pkg.exports["./contracts"], "./dist/contracts/index.js");
  assert.equal(pkg.exports["./package.json"], "./package.json");
  // Lane A4 (#53): the release carries the versioned schemas and the published
  // catalog next to the build output, which is what `catalogId` resolves against.
  assert.deepEqual(pkg.files, ["dist", "schemas/v2", "scenarios/catalog", "README.md", "CHANGELOG.md", "LICENSE"]);

  const built = (await import("../../dist/index.js")) as unknown as {
    readonly default: typeof piWorkflowSimulatorExtension;
    readonly validateReportV1: unknown;
  };
  assert.equal(typeof built.default, "function");
  assert.equal(typeof built.validateReportV1, "function", "the existing public contract surface remains exported");

  const sourceTools: SimulatorToolDefinition[] = [];
  const builtTools: SimulatorToolDefinition[] = [];
  piWorkflowSimulatorExtension({ registerTool: (tool) => sourceTools.push(tool) });
  built.default({ registerTool: (tool) => builtTools.push(tool) });
  assert.deepEqual(
    builtTools.map((tool) => tool.name),
    sourceTools.map((tool) => tool.name),
    "the built entry registers the same tools as the source entry",
  );
  assert.deepEqual(
    sourceTools.map((tool) => tool.name),
    ["simulate_workflow", "validate_workflow_scenario"],
    "one tool runs a scenario, one validates it",
  );
  for (const [index, built] of builtTools.entries()) {
    // pi-workflow-simulator#108: both tools are `deferred` in the build too - the
    // exposure is part of the definition the host reads, so it must survive tsc.
    assert.equal(built.exposure, "deferred", `${built.name} must live behind the workflow-simulator App`);
    assert.deepEqual(built.parameters, sourceTools[index]?.parameters, `${built.name} parameters must survive the build`);
    assert.deepEqual(built.outputSchema, sourceTools[index]?.outputSchema, `${built.name} outputSchema must survive the build`);
  }
  const simulate = builtTools[0];
  assert.equal(simulate?.name, "simulate_workflow");
  const schema = builtTools[0]?.parameters as Record<string, unknown>;
  assert.equal(schema.type, "object");
  assert.equal(schema.anyOf, undefined);
  assert.equal(schema.oneOf, undefined);
  assert.equal(typeof schema.properties, "object");
});
