/**
 * The `pi-app-drawer` seam - the only entry through which this extension surfaces
 * itself (pi-workflow-simulator#108; pi-app-drawer#20 decision 2, pi-app-drawer#11).
 *
 * ---------------------------------------------------------------------------
 * A zero-dependency bridge, not an import
 * ---------------------------------------------------------------------------
 * The bridge lives at `globalThis[Symbol.for("pi-app-drawer.v1")]` and carries its
 * own methods, so this package does not import the drawer and does not require it to
 * load first: the load order does not matter. This module reads the symbol and hands
 * over an `AppManifestInput`; normalising and validating the manifest stay the
 * drawer's facts, not a second copy here.
 *
 * ---------------------------------------------------------------------------
 * Two-phase idempotent registration (decision 2)
 * ---------------------------------------------------------------------------
 *  - phase 1, `register(api)`: when the bridge is already there, queue immediately -
 *    a plugin loaded before the drawer is still claimed;
 *  - phase 2, `session_start`: queue again (idempotent) and *check* - a missing or
 *    unclaimed drawer is reported through `ctx.ui.notify(..., "error")`. It is never
 *    re-routed through `before_agent_start`, and it never disables the tools: an
 *    explicitly named tool call must keep working.
 * Idempotence is keyed on the *bridge object* (a `WeakSet`), not the process: a
 * reloaded drawer brings a new bridge state and is queued into once more, while the
 * same bridge queues exactly once (a second enqueue would force the drawer to
 * arbitrate a duplicate id).
 *
 * ---------------------------------------------------------------------------
 * The manual is referenced, not copied
 * ---------------------------------------------------------------------------
 * `AppManifest.skills` points straight at the manual that already exists
 * (`docs/agents/workflow-simulator.md`); the drawer stores only name/path/summary and
 * `/appskills` reads the body on demand. No `SKILL.md` shell is created for it.
 */
import { fileURLToPath } from "node:url";
import { SIMULATE_WORKFLOW_TOOL_NAME, VALIDATE_WORKFLOW_SCENARIO_TOOL_NAME } from "./tool-names.ts";

/** App id (the drawer registry key; same id from two sources is arbitrated there). */
const APP_ID = "workflow-simulator";
/** ADR #11 group 5: `日志与工作流`. */
const APP_GROUP = "日志与工作流";
/** Bridge contract version (the drawer side's `BRIDGE_VERSION`). */
const BRIDGE_VERSION = 1;
const BRIDGE_KEY = "pi-app-drawer.v1";
const BRIDGE_SYMBOL: symbol = Symbol.for(BRIDGE_KEY);
/** Non-symbol alias channel (the drawer's `BRIDGE_ALIAS`); both point at one state. */
const BRIDGE_ALIAS = "__piAppDrawer";

const SKILL_NAME = "workflow-simulator";

/**
 * Manual path, derived from this module's own location (`src/extension/` and the built
 * `dist/extension/` are both two levels below the package root), so no installed
 * absolute path is hard-coded and a worktree install proves itself.
 */
const SKILL_PATH = fileURLToPath(new URL("../../docs/agents/workflow-simulator.md", import.meta.url));

/** A skill reference: the drawer keeps name/path/summary and reads the body on demand. */
interface AppSkillRef {
  readonly name: string;
  readonly path: string;
  readonly summary?: string;
}

/** The manifest before normalisation (the drawer owns normalisation and validation). */
interface AppManifestInput {
  readonly id: string;
  readonly title: string;
  readonly group: string;
  readonly summary: string;
  readonly tools: readonly string[];
  readonly keywords: readonly string[];
  /**
   * 叶级入口词（pi-workflow-simulator#115 = #112 resolution 定稿）：键域是**工具真名**。
   * 声明即关闭该叶对 App `keywords` 的继承（抽屉 #83 替换语义）：两层词面答的不是同一个
   * 问题——App 词面答「这个 App 干什么」，叶词面答「这一叶怎么被点名」。
   */
  readonly leafKeywords: Readonly<Record<string, readonly string[]>>;
  readonly skills: readonly AppSkillRef[];
  readonly guardPolicy: "off";
  readonly schemaVersion: typeof BRIDGE_VERSION;
}

/**
 * 叶级词表（pi-workflow-simulator#115 = #112 resolution 定稿，两侧各 5 词）。
 *
 * 值是裁定文本的逐字落地：中文≥1 + 纯 ASCII≥1（R3），且不含工具名原文（入口词只放
 * 「用户会怎么叫它」）。冻结理由同清单：桥侧按引用存，就地改写会静默污染队列。
 *
 * **键是 `tool-names.ts` 的两个常量**（pi-workflow-simulator#117 = #114 Q3）：#115 时这里只能是
 * 字面量，因为从本模块 `import` `tool.ts` 会把 `cli/json-simulation` → vendor workflow 整条链
 * 拽进 `tsconfig.strict.json` 的编译面（本文件在 strict 名单里），vendor 侧 3 处
 * `exactOptionalPropertyTypes` 存量错会立刻把严格面判红。`tool-names.ts` 是零 import 的纯常量
 * 模块，所以那条挂账可以无损收口——键域现在只有一个来源。键域不许漂移仍由
 * `test/extension/wording.test.ts` 双向对账（键 == 注册名，幽灵/遗漏各一条）兜住。
 */
const LEAF_KEYWORDS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  [SIMULATE_WORKFLOW_TOOL_NAME]: Object.freeze(["重放工作流", "模拟运行", "事故回放", "replay", "simulate"]),
  [VALIDATE_WORKFLOW_SCENARIO_TOOL_NAME]: Object.freeze(["校验场景", "场景文档", "静态预检", "validate", "scenario"]),
});

/**
 * This extension's manifest. `tools` is the registered definitions' own names as the
 * caller read them, never a second hard-coded list: a tool added to the factory is
 * advertised by the App without an edit here.
 */
function buildManifest(tools: readonly string[]): AppManifestInput {
  return Object.freeze({
    id: APP_ID,
    title: "Workflow 仿真器",
    group: APP_GROUP,
    summary: "把未改动的 pi-subagents workflow 脚本在可信事故场景上重放（Fake Launch），并校验场景本身：不派发真实子代理、模型或工具，不修 workflow，不上传任何东西",
    tools: [...tools],
    // App 词面（#112 定稿）：原 7 条已双语，追加「重放」「事故场景」两枚中文入口词。
    keywords: ["workflow", "simulate", "scenario", "simulation", "工作流", "仿真", "场景", "重放", "事故场景"],
    leafKeywords: LEAF_KEYWORDS,
    skills: [
      {
        name: SKILL_NAME,
        path: SKILL_PATH,
        summary: "workflow-simulator 操作手册：工具速查、真实注册面与门禁排障",
      },
    ],
    // No domain constitution travels with this App, so ADR #11's default applies.
    guardPolicy: "off",
    schemaVersion: BRIDGE_VERSION,
  });
}

/** A host that can carry the bridge (`globalThis`, keyed by the shared symbol). */
type DrawerHost = { [key: symbol]: unknown; __piAppDrawer?: unknown };

/** The drawer's enqueue result; this extension does not consume it beyond naming it. */
interface RegisterOutcome {
  readonly status?: "queued" | "delivered";
  readonly deliveries?: number;
}

/** The bridge members this extension actually uses (the rest is drawer-internal). */
interface DrawerBridge {
  registerApp(input: AppManifestInput, context?: { sourcePlugin?: string }): RegisterOutcome;
  /** An older bridge may lack it: absence counts as unclaimed - the check must decide. */
  isClaimed?: () => boolean;
}

/** Why a registration attempt did not end in a claimed App; tests assert on `code`. */
type DrawerProblemCode = "bridge-absent" | "register-failed" | "drawer-unclaimed";

/** One attempt: `problem === null` iff the manifest is queued *and* the drawer claimed it. */
export interface DrawerAttempt {
  /** Queued by *this* call (idempotent: false for a second call on the same bridge). */
  readonly registered: boolean;
  /** Whether the drawer has claimed the queue (`bridge.isClaimed()`). */
  readonly claimed: boolean;
  readonly problem: { readonly code: DrawerProblemCode; readonly message: string } | null;
}

function hostOf(host?: DrawerHost): DrawerHost {
  // SAFETY: any symbol may index globalThis and TS has no "dynamic key host" type; the
  // narrowing is one cast, and `readBridge` re-checks every member before it is read.
  return host ?? (globalThis as unknown as DrawerHost);
}

/**
 * Read the bridge: either channel is enough, but it must be an object carrying
 * `registerApp`. An unshaped value (an incompatible version, another library owning
 * the name) counts as absent, so the final check names it instead of half-trusting it.
 */
function readBridge(host?: DrawerHost): { bridge: DrawerBridge; key: object } | null {
  const scope = hostOf(host);
  const candidate = scope[BRIDGE_SYMBOL] ?? scope[BRIDGE_ALIAS];
  if (typeof candidate !== "object" || candidate === null) return null;
  const shaped = candidate as { registerApp?: unknown; isClaimed?: unknown };
  if (typeof shaped.registerApp !== "function") return null;
  if (shaped.isClaimed !== undefined && typeof shaped.isClaimed !== "function") return null;
  return { bridge: shaped as DrawerBridge, key: candidate };
}

/** Bridges already queued into (weak, so a replaced bridge stays collectable). */
const queuedInto = new WeakSet<object>();

function claimedOf(bridge: DrawerBridge): boolean {
  if (bridge.isClaimed === undefined) return false;
  try {
    return bridge.isClaimed() === true;
  } catch {
    // A broken claim probe only means "unknown"; fail closed so the check still names it.
    return false;
  }
}

function describe(code: DrawerProblemCode, tools: number, detail?: string): string {
  if (code === "bridge-absent") {
    return `未发现 pi-app-drawer 桥（globalThis[Symbol.for("${BRIDGE_KEY}")]）：${String(tools)} 个 workflow 工具经 workflow-simulator App 上架，请安装并启用 pi-app-drawer`;
  }
  if (code === "register-failed") {
    return `抽屉拒收 workflow-simulator 清单：${detail ?? "原因未知"}（清单本身或桥版本不匹配）`;
  }
  return "workflow-simulator App 已入队但抽屉未认领（isClaimed() 为假）：请确认 pi-app-drawer 已加载；按决策 2 不退回系统提示词注入";
}

/**
 * Register and check (the only entry). Both phases call it:
 *  - idempotent: one `registerApp` per bridge object;
 *  - a rejection by the drawer is *our* manifest's problem, so it becomes a `problem`
 *    the host notification surface can show, never an exception thrown into load;
 *  - the return value describes only what this call observed.
 */
export function ensureAppRegistered(tools: readonly string[]): DrawerAttempt {
  const found = readBridge();
  if (found === null) {
    return {
      registered: false,
      claimed: false,
      problem: { code: "bridge-absent", message: describe("bridge-absent", tools.length) },
    };
  }
  const { bridge, key } = found;
  let registered = false;
  if (!queuedInto.has(key)) {
    try {
      bridge.registerApp(buildManifest(tools), { sourcePlugin: APP_ID });
      queuedInto.add(key);
      registered = true;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      return {
        registered: false,
        claimed: claimedOf(bridge),
        problem: { code: "register-failed", message: describe("register-failed", tools.length, detail) },
      };
    }
  }
  const claimed = claimedOf(bridge);
  return {
    registered,
    claimed,
    problem: claimed ? null : { code: "drawer-unclaimed", message: describe("drawer-unclaimed", tools.length) },
  };
}
