/**
 * Guard: the two leaves' declared wording, landed verbatim from the resolution on
 * pi-workflow-simulator#112 (this ticket: #115).
 *
 * The resolution answered three questions at once and all three are measured here,
 * against the manifest and the definitions a host really receives - never by reading
 * the source:
 *
 *  - 首句: each leaf's description opens with the frozen Chinese action clause (the
 *    first clause is the retrieval surface, pi-app-drawer#95 ②);
 *  - 叶级词表: `leafKeywords` carries exactly the frozen five words per leaf, keyed by
 *    the tool's *real* name - the census is two-way (no ghost key, no uncovered tool);
 *  - App 词面: the two new Chinese entry words are appended, nothing was dropped, and
 *    no entry word equals a tool name (the drawer's `tool-name-in-keywords` rule).
 *
 * The wording is quoted from the resolution, so a later paraphrase is a red test
 * rather than a silent drift.
 */
import test from "node:test";
import assert from "node:assert/strict";
import piWorkflowSimulatorExtension from "../../src/extension/index.ts";
import type { ExtensionApi, SimulatorToolDefinition } from "../../src/extension/types.ts";

/** The frozen table: pi-workflow-simulator#112 comment 13634, landed by #115. */
const RESOLUTION = {
  simulate_workflow: {
    firstClause: "重放未改动的 workflow 脚本并按事故场景返回结构化结果。",
    leafKeywords: ["重放工作流", "模拟运行", "事故回放", "replay", "simulate"],
  },
  validate_workflow_scenario: {
    firstClause: "校验场景文档的结构与引用，不执行目标。",
    leafKeywords: ["校验场景", "场景文档", "静态预检", "validate", "scenario"],
  },
} as const;

/** The seven App entry words that existed before this ticket (none may be dropped). */
const PREVIOUS_APP_KEYWORDS = ["workflow", "simulate", "scenario", "simulation", "工作流", "仿真", "场景"];
/** The two words the resolution appends. */
const APPENDED_APP_KEYWORDS = ["重放", "事故场景"];

const HAN = /\p{Script=Han}/u;
const ASCII_ONLY = /^[\x20-\x7e]+$/;

const BRIDGE_SYMBOL = Symbol.for("pi-app-drawer.v1");
const BRIDGE_ALIAS = "__piAppDrawer";

interface ManifestInput {
  readonly id?: string;
  readonly summary?: string;
  readonly keywords?: readonly string[];
  readonly tools?: readonly string[];
  readonly leafKeywords?: Readonly<Record<string, readonly string[]>>;
}

type DrawerHost = { [key: symbol]: unknown; __piAppDrawer?: unknown };

/** Run the published registration with a fake host and a fake bridge (one pass, both). */
function capture(): { readonly manifest: ManifestInput; readonly tools: readonly SimulatorToolDefinition[] } {
  const tools: SimulatorToolDefinition[] = [];
  const queued: ManifestInput[] = [];
  const bridge = {
    isClaimed: () => true,
    registerApp(input: ManifestInput) {
      queued.push(input);
      return { status: "delivered", deliveries: 1 };
    },
  };
  const host = globalThis as unknown as DrawerHost;
  host[BRIDGE_SYMBOL] = bridge;
  host[BRIDGE_ALIAS] = bridge;
  try {
    const api: ExtensionApi = {
      registerTool(tool: SimulatorToolDefinition) {
        tools.push(tool);
      },
    };
    piWorkflowSimulatorExtension(api);
  } finally {
    delete host[BRIDGE_SYMBOL];
    delete host[BRIDGE_ALIAS];
  }
  const manifest = queued[0];
  assert.ok(manifest !== undefined, "the App was never queued: the manifest is the subject of this test");
  assert.equal(queued.length, 1, "the App must be queued exactly once");
  return { manifest, tools };
}

/** The first clause = everything before the first `。` (the drawer's own split). */
function firstClauseOf(description: string): string {
  const end = description.indexOf("。");
  assert.notEqual(end, -1, `a description must contain a full stop: ${description}`);
  return description.slice(0, end + 1);
}

function descriptionOf(tools: readonly SimulatorToolDefinition[], leaf: keyof typeof RESOLUTION): string {
  const tool = tools.find((entry) => entry.name === leaf);
  assert.ok(tool !== undefined, `leaf ${leaf} is not registered`);
  return tool.description;
}

test("each leaf's first clause is the frozen Chinese action clause", () => {
  const { tools } = capture();
  for (const [leaf, expected] of Object.entries(RESOLUTION)) {
    const clause = firstClauseOf(descriptionOf(tools, leaf as keyof typeof RESOLUTION));
    assert.equal(clause, expected.firstClause, `首句须与 #112 定稿逐字一致（${leaf}）`);
    // 首句是检索面：中文起手是声明面判据 ② 的前提（英文释义退第二句）。
    const lead = /\p{Script=Han}/u.exec(clause)?.[0];
    assert.ok(lead !== undefined, `首句必须以中文起手（${leaf}）: ${clause}`);
  }
});

test("leafKeywords carries the frozen five words per leaf, keyed by the real tool name", () => {
  const { manifest, tools } = capture();
  const declared = manifest.leafKeywords ?? {};
  const names = tools.map((tool) => tool.name).sort();
  // Two-way census: a ghost key makes the drawer reject the whole manifest, and an
  // uncovered tool silently loses its entry words.
  assert.deepEqual(Object.keys(declared).sort(), names, "leafKeywords 的键必须 = 注册名（无幽灵、无遗漏）");
  for (const [leaf, expected] of Object.entries(RESOLUTION)) {
    assert.deepEqual([...(declared[leaf] ?? [])], [...expected.leafKeywords], `叶词表须逐字定稿（${leaf}）`);
  }
});

test("the App appends 重放 / 事故场景 and keeps the seven words it had", () => {
  const { manifest } = capture();
  const keywords = manifest.keywords ?? [];
  for (const word of APPENDED_APP_KEYWORDS) {
    assert.ok(keywords.includes(word), `App 词面缺「${word}」（#112 定稿追加项）`);
  }
  for (const word of PREVIOUS_APP_KEYWORDS) {
    assert.ok(keywords.includes(word), `App 词面丢了原有入口词「${word}」`);
  }
  // R3: the App keyword face stays bilingual.
  assert.ok(keywords.some((word) => HAN.test(word)), "App 词面须有中文入口词");
  assert.ok(keywords.some((word) => ASCII_ONLY.test(word)), "App 词面须有纯 ASCII 入口词");
});

test("no entry word equals a tool name, and every leaf word list stays bilingual", () => {
  const { manifest, tools } = capture();
  const toolNames = new Set(tools.map((tool) => tool.name.trim().toLowerCase()));
  const isToolName = (word: string) => toolNames.has(word.trim().toLowerCase());
  for (const word of manifest.keywords ?? []) {
    assert.equal(isToolName(word), false, `App 入口词「${word}」就是工具名（工具名走 tools 声明）`);
  }
  for (const [leaf, words] of Object.entries(manifest.leafKeywords ?? {})) {
    for (const word of words) {
      assert.equal(isToolName(word), false, `叶 ${leaf} 的入口词「${word}」就是工具名`);
    }
    // R3 on the leaf face: one Chinese word + one pure-ASCII word.
    assert.ok(words.some((word) => HAN.test(word)), `叶 ${leaf} 缺中文入口词`);
    assert.ok(words.some((word) => ASCII_ONLY.test(word)), `叶 ${leaf} 缺纯 ASCII 入口词`);
  }
});
