import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  SIMULATION_EXIT_CODES,
  SIMULATION_OUTCOME_CATEGORIES,
  exitCodeFor,
  faultCategoryViolation,
  isFailingExitCode,
  type SimulationOutcomeCategory,
  type SimulationExitCode,
} from "../../src/report/outcome.ts";
import { VALIDATION_EXIT_CODES } from "../../src/report/v2/validation-outcome.ts";
import { SIMULATION_DETAILS_RENDERERS, VALIDATE_DETAILS_RENDERERS } from "../../src/extension/details.ts";
import { STRUCTURED_OUTCOME_FIELDS, VALIDATE_OUTCOME_FIELDS } from "../../src/extension/schemas.ts";
import type { SimulatorToolDefinition, ToolResult } from "../../src/extension/types.ts";
import { simulateTool, validateTool } from "./extension-harness.ts";
import { makeExitLegs } from "../cli/json-legs.ts";

/**
 * The tool contract of both leaves (pi-workflow-simulator#116, decision #113).
 *
 * Three claims, each measured on the *production* registration and on real runs
 * rather than on a copy of the rules:
 *
 * 1. `exitCode` is an enum in the output schema, not a sentence in the description;
 * 2. `details` is one derived projection of the payload's own field table - the
 *    diagnostics are the only thing a `details` line leaves out, and no tool module
 *    hand-writes one again;
 * 3. `faultCodes` and `outcomeCategory` cannot disagree: faults exist only under a
 *    fault category (exit 4), and every fault category has a real fault-bearing run.
 *
 * The last test is a census over the whole category vocabulary, so a category that
 * becomes reachable tomorrow without being measured here fails the scan instead of
 * passing it silently.
 */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const EXTENSION_DIR = join(ROOT, "src", "extension");

/** Fields a `details` line leaves out: whatever the projection's own plan does not render. */
function omittedBy(fields: readonly string[], renderers: Readonly<Record<string, unknown>>): string[] {
  return fields.filter((field) => !Object.hasOwn(renderers, field));
}

const SIMULATION_DIAGNOSTICS = omittedBy(STRUCTURED_OUTCOME_FIELDS, SIMULATION_DETAILS_RENDERERS);
const VALIDATION_DIAGNOSTICS = omittedBy(VALIDATE_OUTCOME_FIELDS, VALIDATE_DETAILS_RENDERERS);

/** A category carries faults exactly when the tool's own contract assertion accepts one. */
function isFaultClass(category: SimulationOutcomeCategory): boolean {
  return faultCategoryViolation({ outcomeCategory: category, faultCodes: ["probe"] }) === null;
}

interface Call {
  readonly payload: Record<string, unknown>;
  readonly details: Record<string, unknown>;
  readonly isError: boolean;
  readonly text: string;
}

function callOf(result: ToolResult): Call {
  assert.ok(result.structuredContent !== undefined, "a Codemode result carries a structured payload");
  return {
    payload: result.structuredContent as Record<string, unknown>,
    details: result.details as Record<string, unknown>,
    isError: result.isError === true,
    text: result.content[0]?.text ?? "",
  };
}

async function callTool(tool: SimulatorToolDefinition, params: unknown): Promise<Call> {
  return callOf(await tool.execute("contract-1", params, undefined, undefined, undefined));
}

interface OutputSchema {
  readonly required: readonly string[];
  readonly properties: Readonly<Record<string, { readonly enum?: readonly unknown[] }>>;
}

function schemaOf(tool: SimulatorToolDefinition): OutputSchema {
  const schema = tool.outputSchema as {
    readonly required?: readonly string[];
    readonly properties?: Readonly<Record<string, { readonly enum?: readonly unknown[] }>>;
  };
  assert.ok(schema.required !== undefined, "the output schema declares the fields it requires");
  assert.ok(schema.properties !== undefined, "the output schema declares its fields");
  return { required: schema.required, properties: schema.properties };
}

/** A category name the run reported, looked up in the category table (never a second table). */
function categoryNamed(category: string): SimulationOutcomeCategory {
  const known = SIMULATION_OUTCOME_CATEGORIES.find((candidate) => candidate === category);
  assert.ok(known !== undefined, `${category} is not an outcome category`);
  return known;
}

function categoryOf(call: Call): SimulationOutcomeCategory {
  return categoryNamed(String(call.payload["outcomeCategory"]));
}

/** The contract code of a category the run actually reported. */
function exitCodeOf(category: string): number {
  return exitCodeFor(categoryNamed(category));
}

/** The typed exit code a payload carries, looked up in the contract vocabulary. */
function exitCodeValue(call: Call): SimulationExitCode {
  const reported = Number(call.payload["exitCode"]);
  const known = SIMULATION_EXIT_CODES.find((candidate) => candidate === reported);
  assert.ok(known !== undefined, `${reported} is not an exit code`);
  return known;
}

/**
 * Every `details:` *assignment* under `src/extension`, with the code that follows it.
 *
 * The domain is the directory, not a list of files, so a new module that writes a
 * payload is measured by existing. Two shapes are declarations rather than payloads -
 * the interface field in `types.ts` (`readonly details:`) and the accumulator inside
 * `makeDetails` (`const details:`) - and are skipped by keyword, so anything else that
 * names the key is caught whatever it builds.
 */
function detailsSites(): readonly { readonly file: string; readonly line: number; readonly tail: string }[] {
  const sites: { file: string; line: number; tail: string }[] = [];
  for (const entry of readdirSync(EXTENSION_DIR, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".ts")) continue;
    const lines = readFileSync(join(EXTENSION_DIR, entry.name), "utf8").split("\n");
    for (const [index, text] of lines.entries()) {
      for (const match of text.matchAll(/details:/gu)) {
        const at = match.index ?? 0;
        if (/(?:readonly|const|let|var)\s+$/u.test(text.slice(0, at))) continue;
        sites.push({ file: `src/extension/${entry.name}`, line: index + 1, tail: text.slice(at + "details:".length).trim() });
      }
    }
  }
  return sites;
}

function minus(fields: readonly string[], omitted: readonly string[]): string[] {
  return fields.filter((field) => !omitted.includes(field)).sort();
}

function sorted(values: readonly string[]): string[] {
  return [...values].sort();
}

test("the output schema pins the exit code as an enum of the codes a run can produce", () => {
  const [simulate, validate] = [simulateTool(), validateTool()];
  const simulation = schemaOf(simulate).properties["exitCode"]?.enum;
  const validation = schemaOf(validate).properties["exitCode"]?.enum;
  assert.deepEqual(
    (simulation ?? []).slice(),
    [...new Set(SIMULATION_OUTCOME_CATEGORIES.map((category) => exitCodeFor(category)))].sort((a, b) => a - b),
    "the simulate enum is the exit-code vocabulary the category table produces",
  );
  assert.deepEqual((validation ?? []).slice(), [0, 2, 4], "the validate enum is the codes a validation outcome can carry");
});

test("every details is the one derived projection of the payload table", () => {
  const sites = detailsSites();
  // The domain is every authored module of the extension, and the scan is proven
  // non-empty: a renamed directory or an empty glob must fail, not pass.
  assert.ok(sites.length > 0, "the extension surface was scanned and found empty");
  assert.deepEqual(
    [...new Set(sites.map((site) => site.file))].sort(),
    ["src/extension/tool.ts", "src/extension/validate-tool.ts"],
    "a third hand-written details payload is exactly the drift #113 removed",
  );
  for (const site of sites) {
    assert.ok(site.tail.startsWith("makeDetails("), `${site.file}:${site.line} writes details by hand: ${site.tail}`);
  }
});

test("details is the payload minus its diagnostics, for every real run", async () => {
  const legs = makeExitLegs();
  try {
    const tool = simulateTool({ env: {}, homeDir: legs.fixture.base.homeDir, packageRoot: legs.fixture.packageRoot });
    const calls: Call[] = [];
    for (const leg of legs.legs) {
      calls.push(await callTool(tool, { scenario: leg.scenarioPath, context: { cwd: legs.fixture.base.cwd } }));
    }
    calls.push(await callTool(tool, {}));
    assert.equal(calls.length, legs.legs.length + 1);
    const schema = schemaOf(tool);
    for (const call of calls) {
      assert.deepEqual(sorted(Object.keys(call.payload)), sorted([...schema.required]), "the payload is exactly its field list");
      assert.deepEqual(sorted(Object.keys(call.payload)), sorted([...STRUCTURED_OUTCOME_FIELDS]), "the payload is the shared table");
      assert.deepEqual(
        sorted(Object.keys(call.details)),
        minus([...STRUCTURED_OUTCOME_FIELDS], SIMULATION_DIAGNOSTICS),
        `details must be the payload minus its diagnostics: ${call.text}`,
      );
      for (const field of SIMULATION_DIAGNOSTICS) {
        assert.equal(Object.hasOwn(call.details, field), false, `details must not repeat ${field}`);
      }
    }

    const validate = validateTool({ packageRoot: legs.fixture.packageRoot });
    const valid = await callTool(validate, { scenario: legs.legs[0]?.scenarioPath, context: { cwd: legs.fixture.base.cwd } });
    const refusedPath = legs.legs.find((leg) => leg.id === "exit-2");
    assert.ok(refusedPath !== undefined);
    const refused = await callTool(validate, { scenario: refusedPath.scenarioPath, context: { cwd: legs.fixture.base.cwd } });
    const validateSchema = schemaOf(validate);
    for (const call of [valid, refused]) {
      assert.deepEqual(sorted(Object.keys(call.payload)), sorted([...validateSchema.required]), "the payload is exactly its field list");
      assert.deepEqual(
        sorted(Object.keys(call.details)),
        minus([...validateSchema.required], VALIDATION_DIAGNOSTICS),
        `details must be the payload minus its diagnostics: ${call.text}`,
      );
    }
  } finally {
    legs.dispose();
  }
});

/** Every category a real run can produce, with the payload that carries it. */
function catalogue(calls: readonly Call[]): Map<string, Call> {
  const byCategory = new Map<string, Call>();
  for (const call of calls) {
    const category = String(call.payload["outcomeCategory"]);
    if (!byCategory.has(category)) byCategory.set(category, call);
  }
  return byCategory;
}

test("faultCodes and the outcome category cannot disagree, over the whole vocabulary", async () => {
  const legs = makeExitLegs();
  const blocked = makeExitLegs();
  try {
    const tool = simulateTool({ env: {}, homeDir: legs.fixture.base.homeDir, packageRoot: legs.fixture.packageRoot });
    const calls: Call[] = [];
    for (const leg of legs.legs) {
      calls.push(await callTool(tool, { scenario: leg.scenarioPath, context: { cwd: legs.fixture.base.cwd } }));
    }
    calls.push(await callTool(tool, {}));
    // A faulted run whose evidence cannot land: report-failed *with* fault codes.
    blocked.fixture.base.writeRaw("work/project/.pi/artifacts", "not a directory\n");
    const blockedTool = simulateTool({ env: {}, homeDir: blocked.fixture.base.homeDir, packageRoot: blocked.fixture.packageRoot });
    const faulted = blocked.legs.find((leg) => leg.id === "exit-4");
    assert.ok(faulted !== undefined);
    calls.push(await callTool(blockedTool, { scenario: faulted.scenarioPath, context: { cwd: blocked.fixture.base.cwd } }));

    const seen = catalogue(calls);
    assert.deepEqual(sorted([...seen.keys()]), sorted([...SIMULATION_OUTCOME_CATEGORIES]), "every category is measured, and none is invented");

    const faultedCalls = calls.filter((call) => (call.payload["faultCodes"] as readonly string[]).length > 0);
    assert.ok(faultedCalls.length > 0, "the census carries at least one real faulted run");
    for (const call of faultedCalls) {
      const category = String(call.payload["outcomeCategory"]);
      assert.equal(exitCodeOf(category), 4, `a faulted run is exit 4, got ${category}`);
    }
    for (const call of calls) {
      const category = categoryOf(call);
      const faults = call.payload["faultCodes"] as readonly string[];
      if (!isFaultClass(category)) {
        assert.deepEqual([...faults], [], `${category} is not a fault category and must carry no fault code`);
      }
      assert.equal(
        faultCategoryViolation({ outcomeCategory: category, faultCodes: faults }),
        null,
        `${category}: the tool's own contract assertion accepts the payload it returned`,
      );
      assert.doesNotMatch(call.text, /violates the tool contract/u, "the tool refuses a payload that breaches its own contract");
    }
    // Both directions of the class correspondence: no category outside the fault class
    // carries a fault, and every member of the class has a fault-bearing run.
    for (const category of SIMULATION_OUTCOME_CATEGORIES) {
      const carries = faultedCalls.some((call) => categoryOf(call) === category);
      assert.equal(carries, isFaultClass(category), `${category}: faults present iff the category is a fault category`);
    }
  } finally {
    legs.dispose();
    blocked.dispose();
  }
});

test("isError follows the exit code and nothing else", async () => {
  const legs = makeExitLegs();
  try {
    const tool = simulateTool({ env: {}, homeDir: legs.fixture.base.homeDir, packageRoot: legs.fixture.packageRoot });
    const calls: Call[] = [];
    for (const leg of legs.legs) {
      calls.push(await callTool(tool, { scenario: leg.scenarioPath, context: { cwd: legs.fixture.base.cwd } }));
    }
    calls.push(await callTool(tool, {}));
    assert.ok(calls.length > 0);
    for (const call of calls) {
      const code = exitCodeValue(call);
      assert.equal(call.isError, isFailingExitCode(code), `isError is the contract derivation of exit ${code} alone: ${call.text}`);
      assert.equal(call.isError, code === 2 || code === 4, `exit ${code}: 2 and 4 are the failing codes`);
    }
    const unsupported = calls.find((call) => call.payload["outcomeCategory"] === "unsupported");
    assert.ok(unsupported !== undefined, "an exit-3 run is part of the census");
    assert.equal(unsupported.isError, false, "a modelled refusal is not a tool failure");
  } finally {
    legs.dispose();
  }
});

test("the contract vocabularies are derived, complete and agree in both directions", () => {
  // Exit codes: every category's code is in the vocabulary, every vocabulary member has
  // a producing category, and there is nothing else in it.
  const produced = SIMULATION_OUTCOME_CATEGORIES.map((category) => exitCodeFor(category));
  assert.deepEqual([...SIMULATION_EXIT_CODES].sort((left, right) => left - right), [...new Set(produced)].sort((left, right) => left - right));
  for (const category of SIMULATION_OUTCOME_CATEGORIES) {
    assert.equal(SIMULATION_EXIT_CODES.includes(exitCodeFor(category)), true, `exit ${exitCodeFor(category)} is in the vocabulary`);
  }
  for (const code of SIMULATION_EXIT_CODES) {
    assert.equal(produced.some((candidate) => candidate === code), true, `exit ${code} has a producing category`);
  }
  // The fault class is the exit-4 class, and the assertion agrees over the whole domain.
  assert.deepEqual(
    SIMULATION_OUTCOME_CATEGORIES.filter((category) => isFaultClass(category)).sort(),
    SIMULATION_OUTCOME_CATEGORIES.filter((category) => exitCodeFor(category) === 4).sort(),
  );
  for (const category of SIMULATION_OUTCOME_CATEGORIES) {
    assert.equal(isFaultClass(category), exitCodeFor(category) === 4, `${category}: fault class membership`);
    assert.equal(faultCategoryViolation({ outcomeCategory: category, faultCodes: [] }), null, `${category}: no faults is always legal`);
  }
  // isError: the derivation is exactly "the two 'no answer' codes", over the whole domain.
  const failing = SIMULATION_EXIT_CODES.filter((code) => isFailingExitCode(code));
  assert.deepEqual(failing, [2, 4], "the failing codes are the two 'no answer' codes");
  for (const code of SIMULATION_EXIT_CODES) {
    assert.equal(isFailingExitCode(code), code === 2 || code === 4, `exit ${code}: the derivation`);
  }
  // The validate leaf's codes are exit codes this package already speaks.
  for (const code of VALIDATION_EXIT_CODES) {
    assert.equal(SIMULATION_EXIT_CODES.includes(code), true, `validate's exit ${code} is a documented exit code`);
  }
});
