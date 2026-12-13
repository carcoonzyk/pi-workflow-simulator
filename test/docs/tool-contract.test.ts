import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SIMULATION_OUTCOME_CATEGORIES, exitCodeFor, faultCategoryViolation, type SimulationOutcomeCategory } from "../../src/report/outcome.ts";
import { SIMULATION_DETAILS_RENDERERS, VALIDATE_DETAILS_RENDERERS } from "../../src/extension/details.ts";
import { STRUCTURED_OUTCOME_FIELDS, VALIDATE_OUTCOME_FIELDS } from "../../src/extension/schemas.ts";
import type { SimulatorToolDefinition } from "../../src/extension/types.ts";
import { simulateTool, validateTool } from "../extension/extension-harness.ts";

/**
 * `docs/tool-contract.md`, measured against the code it documents
 * (pi-workflow-simulator#116, decision #113 Q4).
 *
 * The document is the shared contract of the two leaves, so it is the one page a
 * caller reads before writing a Codemode script - which makes every sentence in it a
 * claim that can rot. Nothing here re-states the rules: the exit-code vocabulary, the
 * category table, the `isError` derivation and the `details` field lists are read from
 * the registered tool definitions and from the contract modules, and the page must
 * agree with them in both directions (no missing row, no invented row).
 */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const DOCUMENT = join(ROOT, "docs", "tool-contract.md");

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

/** The rows of the table whose header line is exactly `header`, separator excluded. */
function tableRows(text: string, header: string): string[][] {
  const lines = text.split("\n");
  const start = lines.indexOf(header);
  assert.ok(start >= 0, `the contract document has the table "${header}"`);
  const rows: string[][] = [];
  for (const line of lines.slice(start + 1)) {
    if (!line.startsWith("|")) break;
    const cells = line
      .split("|")
      .slice(1, -1)
      .map((cell) => cell.trim().replaceAll("`", ""));
    if (cells.every((cell) => /^:?-+:?$/u.test(cell))) continue;
    rows.push(cells);
  }
  return rows;
}

function readDocument(): string {
  assert.equal(existsSync(DOCUMENT), true, "the two leaves share one contract page: docs/tool-contract.md");
  return readFileSync(DOCUMENT, "utf8");
}

function splitList(cell: string): string[] {
  return cell
    .split(/[,，/]/u)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

function sorted(values: readonly string[]): string[] {
  return [...values].sort();
}

/**
 * What each leaf's `details` line leaves out, read from its own projection: the payload
 * fields the renderers do not cover. A second list here would be the drift this test is
 * supposed to catch.
 */
function omittedBy(payload: readonly string[], renderers: Readonly<Record<string, unknown>>): string[] {
  return payload.filter((field) => !Object.hasOwn(renderers, field));
}

const DOCUMENTED_OMITTED = new Map<string, readonly string[]>([
  ["simulate_workflow", omittedBy(STRUCTURED_OUTCOME_FIELDS, SIMULATION_DETAILS_RENDERERS)],
  ["validate_workflow_scenario", omittedBy(VALIDATE_OUTCOME_FIELDS, VALIDATE_DETAILS_RENDERERS)],
]);

function minus(fields: readonly string[], omitted: readonly string[]): string[] {
  return fields.filter((field) => !omitted.includes(field)).sort();
}

const EXIT_CODE_HEADER = "| 退出码 | 类别 | isError | 语义 |";

test("the exit-code table is the vocabulary the categories produce", () => {
  const rows = tableRows(readDocument(), EXIT_CODE_HEADER);
  assert.equal(rows.length, 5, "the contract has exactly five exit codes");
  const codes = rows.map((row) => Number(row[0]));
  const produced = [...new Set(SIMULATION_OUTCOME_CATEGORIES.map((category) => String(exitCodeFor(category))))];
  assert.deepEqual(sorted(codes.map(String)), sorted(produced), "the documented codes are the codes the category table produces");
  for (const row of rows) {
    const code = Number(row[0]);
    assert.equal(Number.isInteger(code), true, `exit code row must start with a code: ${row.join(" | ")}`);
    assert.equal((row[3]?.length ?? 0) > 0, true, `exit ${code} must say what it means`);
  }
});

test("every category is documented under the code it actually exits with", () => {
  const rows = tableRows(readDocument(), EXIT_CODE_HEADER);
  const documented = new Map<string, number>();
  for (const row of rows) {
    for (const category of splitList(row[1] ?? "")) {
      assert.equal(documented.has(category), false, `${category} is documented once`);
      documented.set(category, Number(row[0]));
    }
  }
  assert.deepEqual(sorted([...documented.keys()]), sorted([...SIMULATION_OUTCOME_CATEGORIES]), "documented categories are exactly the outcome categories");
  for (const category of SIMULATION_OUTCOME_CATEGORIES) {
    assert.equal(documented.get(category), exitCodeFor(category), `${category} is documented under its own exit code`);
  }
});

test("the documented isError column is the derivation the code applies", () => {
  const rows = tableRows(readDocument(), EXIT_CODE_HEADER);
  for (const row of rows) {
    const code = Number(row[0]);
    const documented = row[2];
    assert.equal(documented, code === 2 || code === 4 ? "是" : "否", `exit ${code} is${code === 2 || code === 4 ? "" : " not"} a tool failure`);
  }
});

test("each leaf documents the exit codes its own schema advertises", () => {
  const rows = tableRows(readDocument(), "| 叶 | 退出码枚举 | 输出 schema 单源 |");
  const documented = new Map(rows.map((row) => [row[0] ?? "", splitList(row[1] ?? "")]));
  for (const tool of [simulateTool(), validateTool()]) {
    const advertised = (schemaOf(tool).properties["exitCode"]?.enum ?? []).map(String);
    assert.deepEqual(sorted(documented.get(tool.name) ?? []), sorted(advertised), `${tool.name} documents the enum its schema pins`);
  }
});

test("the details table is each leaf's payload minus the diagnostics it declares", () => {
  const rows = tableRows(readDocument(), "| 叶 | details 字段 | 省略字段 |");
  const documented = new Map(rows.map((row) => [row[0] ?? "", row]));
  for (const tool of [simulateTool(), validateTool()]) {
    const row = documented.get(tool.name);
    assert.ok(row !== undefined, `${tool.name} has a details row`);
    const omitted = DOCUMENTED_OMITTED.get(tool.name);
    assert.ok(omitted !== undefined, `${tool.name} is part of the details census`);
    assert.deepEqual(sorted(splitList(row[2] ?? "")), sorted(omitted), `${tool.name} documents the diagnostics it omits`);
    assert.deepEqual(sorted(splitList(row[1] ?? "")), minus(schemaOf(tool).required, omitted), `${tool.name} documents the details keys it really returns`);
  }
});

test("the fault class is documented as the exit-4 class, and both directions are stated", () => {
  const rows = tableRows(readDocument(), "| 事实 | 取值 |");
  const documented = new Map(rows.map((row) => [row[0] ?? "", row[1] ?? ""]));
  const faultClass = splitList(documented.get("故障类（faultCodes 可非空）") ?? "");
  const faultCategory = (category: string): SimulationOutcomeCategory => {
    const known = SIMULATION_OUTCOME_CATEGORIES.find((candidate) => candidate === category);
    assert.ok(known !== undefined, `${category} is not an outcome category`);
    return known;
  };
  const carriesFaults = (category: string) => faultCategoryViolation({ outcomeCategory: faultCategory(category), faultCodes: ["probe"] }) === null;
  assert.deepEqual(
    sorted(faultClass),
    sorted(SIMULATION_OUTCOME_CATEGORIES.filter((category) => carriesFaults(category))),
    "the documented fault class is the class the contract assertion accepts",
  );
  // The other direction the page states: nothing outside the documented class may carry a
  // fault code, checked over the whole vocabulary rather than over the examples.
  for (const category of SIMULATION_OUTCOME_CATEGORIES) {
    if (faultClass.includes(category)) continue;
    assert.notEqual(
      faultCategoryViolation({ outcomeCategory: category, faultCodes: ["probe"] }),
      null,
      `${category} is documented as a non-fault category and must refuse a fault code`,
    );
  }
  assert.match(documented.get("故障类之外") ?? "", /faultCodes 恒为空/u, "the outside direction is stated, not implied");
});

test("every module the contract cites exists", () => {
  const rows = tableRows(readDocument(), "| 事实 | 单源位置 |");
  assert.ok(rows.length > 0, "the contract names where each fact lives");
  for (const row of rows) {
    const path = (row[1] ?? "").split(":")[0] ?? "";
    assert.equal(existsSync(join(ROOT, path)), true, `${path} is cited but missing`);
  }
});
