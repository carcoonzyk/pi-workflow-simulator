#!/usr/bin/env node
/**
 * `check:surface` — the gate leg that measures the two tools' *published surface*
 * against the single source it claims to have (pi-workflow-simulator#117, decision
 * #114 Q2/Q3). Three predicates, each able to fail on its own:
 *
 *  ① 词面      every leaf opens with a Chinese action clause; the App word face and the
 *              per-leaf word face stay bilingual, duplicate-free and free of tool names.
 *  ② 三点一致  `src/extension/tool-names.ts` (the golden source), the names the
 *              registered definitions carry, and the App manifest's `tools` list are one
 *              set, in both directions.
 *  ③ 契约一致  `docs/tool-contract.md` agrees with the code it documents: the exit codes
 *              the category table produces, the enum each leaf's schema advertises, the
 *              `details` projection, the fault class, and every file it cites.
 *
 * Everything is read from the production path - the extension's default export runs
 * against a fake host and a fake drawer bridge - and the document is parsed rather than
 * restated: a rule copied into this file would be a fourth address for a fact that is
 * supposed to have one. Exit status: 0 = clean, 1 = at least one problem.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import * as GOLDEN from "../src/extension/tool-names.ts";
import piWorkflowSimulatorExtension from "../src/extension/index.ts";
import { SIMULATION_DETAILS_RENDERERS, VALIDATE_DETAILS_RENDERERS } from "../src/extension/details.ts";
import { SIMULATION_OUTCOME_CATEGORIES, exitCodeFor, faultCategoryViolation } from "../src/report/outcome.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CONTRACT_DOCUMENT = join(ROOT, "docs", "tool-contract.md");

/** Chinese lead (pi-app-drawer#95 ②), bilingual faces (R3), tool names as the host spells them. */
const HAN = /\p{Script=Han}/u;
const ASCII_ONLY = /^[\x20-\x7e]+$/u;
const TOOL_NAME = /^[a-z][a-z0-9_]*$/u;

const BRIDGE_SYMBOL = Symbol.for("pi-app-drawer.v1");
const BRIDGE_ALIAS = "__piAppDrawer";

/** The `details` projection of each leaf, addressed by the golden name (no second literal). */
const RENDERERS_BY_NAME = new Map([
  [GOLDEN.SIMULATE_WORKFLOW_TOOL_NAME, SIMULATION_DETAILS_RENDERERS],
  [GOLDEN.VALIDATE_WORKFLOW_SCENARIO_TOOL_NAME, VALIDATE_DETAILS_RENDERERS],
]);

/** One registration pass: the registered definitions *and* the manifest the drawer receives. */
function capture() {
  /** @type {any[]} */ const tools = [];
  /** @type {any[]} */ const queued = [];
  const bridge = {
    isClaimed: () => true,
    registerApp(input) {
      queued.push(input);
      return { status: "delivered", deliveries: 1 };
    },
  };
  const host = globalThis;
  host[BRIDGE_SYMBOL] = bridge;
  host[BRIDGE_ALIAS] = bridge;
  try {
    piWorkflowSimulatorExtension({ registerTool: (tool) => tools.push(tool) });
  } finally {
    delete host[BRIDGE_SYMBOL];
    delete host[BRIDGE_ALIAS];
  }
  return { tools, manifest: queued[0] };
}

const sorted = (values) => [...values].sort();

/** Both directions of a set comparison, so "missing" and "ghost" stay different messages. */
function setDelta(leftLabel, left, rightLabel, right) {
  const problems = [];
  const leftSet = new Set(left);
  const rightSet = new Set(right);
  for (const value of leftSet) if (!rightSet.has(value)) problems.push(`${rightLabel} 缺「${value}」（${leftLabel} 有）`);
  for (const value of rightSet) if (!leftSet.has(value)) problems.push(`${leftLabel} 缺「${value}」（${rightLabel} 有）`);
  if (leftSet.size !== left.length) problems.push(`${leftLabel} 有重复项: ${left.join(", ")}`);
  if (rightSet.size !== right.length) problems.push(`${rightLabel} 有重复项: ${right.join(", ")}`);
  return problems;
}

/** Word-face rules of one entry-word list (the App face and every leaf face share them). */
function wordListProblems(label, words, isToolName) {
  const problems = [];
  const seen = new Set();
  for (const word of words) {
    if (word.length === 0 || word.trim() !== word) problems.push(`${label}「${word}」为空或含首尾空白`);
    if (isToolName(word)) problems.push(`${label}「${word}」就是工具名（工具名走 tools 声明）`);
    if (seen.has(word)) problems.push(`${label}「${word}」重复`);
    seen.add(word);
  }
  return problems;
}

/** ① 词面: the leaf first clauses and both entry-word faces. */
function wording({ tools, manifest }) {
  if (manifest === undefined) return { problems: ["App 清单没有入队，词面无从测量（先看 ② 的桥接）"], summary: "无清单" };
  const problems = [];
  const lowered = new Set(tools.map((tool) => String(tool.name).trim().toLowerCase()));
  const isToolName = (word) => lowered.has(String(word).trim().toLowerCase());

  for (const tool of tools) {
    const description = String(tool.description ?? "");
    const end = description.indexOf("。");
    if (end === -1) problems.push(`${tool.name}: 描述没有中文句号收尾的首句（检索面判据 #112）`);
    else if (!HAN.test(description.slice(0, 1))) problems.push(`${tool.name}: 首句未以中文起手: ${description.slice(0, end + 1)}`);
  }

  const keywords = Array.isArray(manifest.keywords) ? manifest.keywords.map(String) : [];
  if (keywords.length === 0) problems.push("App 词面为空");
  if (!keywords.some((word) => HAN.test(word))) problems.push("App 词面缺中文入口词（R3 双语）");
  if (!keywords.some((word) => ASCII_ONLY.test(word))) problems.push("App 词面缺纯 ASCII 入口词（R3 双语）");
  problems.push(...wordListProblems("App 入口词", keywords, isToolName));

  const leaf = manifest.leafKeywords;
  if (leaf === null || typeof leaf !== "object" || Array.isArray(leaf)) {
    problems.push("清单没有 leafKeywords：每个注册名都要有一份叶级入口词（声明即关闭 App 词面继承）");
    return { problems, summary: `${tools.length} 叶 / ${keywords.length} App 词 / 叶词表缺失` };
  }
  const names = tools.map((tool) => String(tool.name));
  problems.push(...setDelta("注册名", sorted(names), "leafKeywords 键", sorted(Object.keys(leaf))));
  let leafWords = 0;
  for (const [name, words] of Object.entries(leaf)) {
    const list = Array.isArray(words) ? words.map(String) : [];
    leafWords += list.length;
    if (list.length === 0) problems.push(`叶 ${name} 的入口词为空`);
    if (!list.some((word) => HAN.test(word))) problems.push(`叶 ${name} 缺中文入口词（R3 双语）`);
    if (!list.some((word) => ASCII_ONLY.test(word))) problems.push(`叶 ${name} 缺纯 ASCII 入口词（R3 双语）`);
    problems.push(...wordListProblems(`叶 ${name} 的入口词`, list, isToolName));
  }
  return { problems, summary: `${tools.length} 叶 / ${keywords.length} App 词 / ${leafWords} 叶词` };
}

/** ② 三点一致: golden source == registered names == App manifest. */
function threePoints({ tools, manifest }) {
  const problems = [];
  const golden = Object.entries(GOLDEN)
    .filter(([, value]) => typeof value === "string")
    .map(([, value]) => value);
  if (golden.length !== 2) problems.push(`tool-names.ts 应导出恰好两个工具名常量，实为 ${golden.length}: ${golden.join(", ")}`);
  for (const name of golden) if (!TOOL_NAME.test(name)) problems.push(`tool-names.ts 的工具名不合规: 「${name}」`);

  const registered = tools.map((tool) => String(tool.name));
  const advertised = Array.isArray(manifest?.tools) ? manifest.tools.map(String) : [];
  problems.push(...setDelta("tool-names.ts", golden, "注册名", registered));
  problems.push(...setDelta("tool-names.ts", golden, "App 清单", advertised));
  problems.push(...setDelta("注册名", registered, "App 清单", advertised));
  return { problems, summary: `${golden.length} 常量 / ${registered.length} 注册名 / ${advertised.length} App 名单` };
}

/** The rows of the table whose header line is exactly `header`, or null when absent. */
function tableRows(text, header) {
  const lines = text.split("\n");
  const start = lines.indexOf(header);
  if (start < 0) return null;
  const rows = [];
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

const splitList = (cell) => String(cell ?? "").split(/[,，/]/u).map((entry) => entry.trim()).filter((entry) => entry.length > 0);
const enumOf = (tool) => (Array.isArray(tool.outputSchema?.properties?.exitCode?.enum) ? tool.outputSchema.properties.exitCode.enum.map(String) : []);

/** ③ 契约一致: `docs/tool-contract.md` against the code it documents. */
function contract({ tools }) {
  const problems = [];
  let text;
  try {
    text = readFileSync(CONTRACT_DOCUMENT, "utf8");
  } catch {
    return { problems: [`读不到契约文档: ${CONTRACT_DOCUMENT}`], summary: "文档缺失" };
  }
  const section = (header, label) => {
    const rows = tableRows(text, header);
    if (rows === null) problems.push(`契约文档缺少表格「${label}」（表头须逐字为 ${header}）`);
    return rows;
  };

  // ③-1 the five exit codes: the codes the category table produces, one row each.
  const exitRows = section("| 退出码 | 类别 | isError | 语义 |", "退出码");
  const documentedCategories = new Map();
  if (exitRows !== null) {
    const produced = sorted([...new Set(SIMULATION_OUTCOME_CATEGORIES.map((category) => String(exitCodeFor(category))))]);
    problems.push(...setDelta("类别表产生的退出码", produced, "文档退出码", exitRows.map((row) => String(row[0]))));
    for (const row of exitRows) {
      const code = Number(row[0]);
      if (!Number.isInteger(code)) problems.push(`退出码行没有以数字起手: ${row.join(" | ")}`);
      const expectedError = code === 2 || code === 4 ? "是" : "否";
      if ((row[2] ?? "") !== expectedError) problems.push(`退出码 ${code} 的 isError 列应为「${expectedError}」，文档写「${row[2] ?? ""}」`);
      if ((row[3] ?? "").length === 0) problems.push(`退出码 ${code} 没有语义说明`);
      for (const category of splitList(row[1])) {
        if (documentedCategories.has(category)) problems.push(`类别 ${category} 被写进两行`);
        documentedCategories.set(category, code);
      }
    }
    for (const category of SIMULATION_OUTCOME_CATEGORIES) {
      const documented = documentedCategories.get(category);
      if (documented === undefined) problems.push(`类别 ${category} 没有写进退出码表`);
      else if (documented !== exitCodeFor(category)) problems.push(`类别 ${category} 写在退出码 ${documented}，代码产生的是 ${exitCodeFor(category)}`);
    }
    for (const category of documentedCategories.keys()) {
      if (!SIMULATION_OUTCOME_CATEGORIES.includes(category)) problems.push(`文档写了不存在的类别 ${category}`);
    }
  }

  // ③-2 each leaf advertises exactly the codes its own schema pins.
  const leafRows = section("| 叶 | 退出码枚举 | 输出 schema 单源 |", "每叶退出码");
  if (leafRows !== null) {
    const documentedEnums = new Map(leafRows.map((row) => [row[0] ?? "", splitList(row[1])]));
    for (const tool of tools) {
      const documented = documentedEnums.get(String(tool.name));
      if (documented === undefined) problems.push(`契约文档没有 ${tool.name} 的退出码行`);
      else problems.push(...setDelta(`${tool.name} schema 退出码`, enumOf(tool), `文档 ${tool.name} 退出码`, documented));
    }
    for (const name of documentedEnums.keys()) {
      if (!tools.some((tool) => String(tool.name) === name)) problems.push(`契约文档写了未注册的叶 ${name}`);
    }
  }

  // ③-3 the details table is each leaf's payload minus the diagnostics it omits.
  const detailsRows = section("| 叶 | details 字段 | 省略字段 |", "details");
  if (detailsRows !== null) {
    const documentedDetails = new Map(detailsRows.map((row) => [row[0] ?? "", row]));
    for (const tool of tools) {
      const name = String(tool.name);
      const renderers = RENDERERS_BY_NAME.get(name);
      const row = documentedDetails.get(name);
      if (renderers === undefined) problems.push(`${name} 没有登记的 details 投影（RENDERERS_BY_NAME）`);
      if (row === undefined) problems.push(`契约文档没有 ${name} 的 details 行`);
      if (renderers === undefined || row === undefined) continue;
      const payload = Array.isArray(tool.outputSchema?.required) ? tool.outputSchema.required.map(String) : [];
      const kept = payload.filter((field) => Object.hasOwn(renderers, field));
      const omitted = payload.filter((field) => !Object.hasOwn(renderers, field));
      problems.push(...setDelta(`${name} details 字段`, kept, `文档 ${name} details 字段`, splitList(row[1])));
      problems.push(...setDelta(`${name} 省略字段`, omitted, `文档 ${name} 省略字段`, splitList(row[2])));
    }
  }

  // ③-4 the fault class is the class the contract assertion accepts, both directions.
  const factRows = section("| 事实 | 取值 |", "事实取值");
  if (factRows !== null) {
    const facts = new Map(factRows.map((row) => [row[0] ?? "", row[1] ?? ""]));
    const carriesFaults = (category) => faultCategoryViolation({ outcomeCategory: category, faultCodes: ["probe"] }) === null;
    const actualFaults = SIMULATION_OUTCOME_CATEGORIES.filter((category) => carriesFaults(category));
    problems.push(...setDelta("代码里的故障类", sorted(actualFaults), "文档故障类", sorted(splitList(facts.get("故障类（faultCodes 可非空）")))));
    if (!/faultCodes 恒为空/u.test(facts.get("故障类之外") ?? "")) problems.push("契约文档没有把「故障类之外 faultCodes 恒为空」写成显式句子");
  }

  // ③-5 every single source the page cites exists.
  const sourceRows = section("| 事实 | 单源位置 |", "单源位置");
  if (sourceRows !== null) {
    if (sourceRows.length === 0) problems.push("契约文档的单源位置表是空的");
    for (const row of sourceRows) {
      const cited = String(row[1] ?? "").split(":")[0].trim();
      if (cited.length === 0) problems.push(`单源位置行没有文件: ${row.join(" | ")}`);
      else if (!existsSync(join(ROOT, cited))) problems.push(`单源位置引用的文件不存在: ${cited}`);
    }
  }

  return {
    problems,
    summary: `${exitRows?.length ?? 0} 退出码 / ${leafRows?.length ?? 0} 叶行 / ${sourceRows?.length ?? 0} 单源引用`,
  };
}

function main() {
  const captured = capture();
  const predicates = [["① 词面", wording], ["② 三点一致", threePoints], ["③ 契约一致", contract]];
  const lines = [`surface lint: ${predicates.length} predicates / ${captured.tools.length} 注册叶 / ${captured.manifest?.tools?.length ?? 0} App 名单`];
  let failed = 0;
  for (const [label, measure] of predicates) {
    const { problems, summary } = measure(captured);
    if (problems.length === 0) {
      lines.push(`  ✔ ${label}（${summary}）`);
      continue;
    }
    failed += 1;
    lines.push(`  ✖ ${label}（${summary}，${problems.length} 条）`);
    for (const problem of problems) lines.push(`      - ${problem}`);
  }
  lines.push(failed === 0 ? "surface lint OK" : `surface lint FAILED: ${failed}/${predicates.length} predicates red`);
  process.stdout.write(`${lines.join("\n")}\n`);
  process.exitCode = failed === 0 ? 0 : 1;
}

main();
