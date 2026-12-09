import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { isAbsolute, join, sep } from "node:path";
import piWorkflowSimulatorExtension from "../../src/extension/index.ts";
import type { ExtensionApi, ExtensionContext, SimulatorToolDefinition } from "../../src/extension/types.ts";

/**
 * Guard: the `pi-workflow-simulator` -> `pi-app-drawer` seam (pi-workflow-simulator#108;
 * pi-app-drawer#20 decision 2, pi-app-drawer#11).
 *
 * Every claim is measured by running the default export with a fake host and a fake
 * bridge - never by grepping the source:
 *
 *  - two-phase idempotent registration: `register(api)` queues the moment the bridge is
 *    present; `session_start` queues again and checks. Idempotence is keyed on the
 *    *bridge object*, so a reloaded drawer (a new bridge state) is queued into once
 *    more, while the same bridge queues exactly once;
 *  - the manifest: `id` / `group` (ADR #11 group `日志与工作流`) / `guardPolicy: "off"`
 *    (no domain constitution travels with this App) / `tools` = the names the
 *    registered definitions carry (not a second literal list) / `skills` points at the
 *    manual that already exists, as an absolute path that is really on disk;
 *  - a missing or unclaimed drawer is reported through `ctx.ui.notify(..., "error")`,
 *    and nothing re-routes it through `before_agent_start` nor disables the tools.
 */

const BRIDGE_SYMBOL = Symbol.for("pi-app-drawer.v1");
const BRIDGE_ALIAS = "__piAppDrawer";

/** The manifest a plugin hands over, before the drawer normalises it. */
interface ManifestInput {
  readonly id?: string;
  readonly title?: string;
  readonly group?: string;
  readonly summary?: string;
  readonly tools?: readonly string[];
  readonly keywords?: readonly string[];
  readonly skills?: readonly { readonly name?: string; readonly path?: string; readonly summary?: string }[];
  readonly mustReadRules?: string | readonly string[];
  readonly guardPolicy?: string;
}

interface RegisterOutcome {
  readonly status: "queued" | "delivered";
  readonly deliveries: number;
}

/** The drawer's process-level bridge, faithful only to the members this extension uses. */
interface FakeBridge {
  readonly calls: ManifestInput[];
  isClaimed(): boolean;
  registerApp(input: ManifestInput, context?: unknown): RegisterOutcome;
  failWith?: Error;
}

type DrawerHost = { [key: symbol]: unknown; __piAppDrawer?: unknown };

function makeBridge(options: { claimed?: boolean; failWith?: Error } = {}): FakeBridge {
  const claimed = options.claimed === true;
  return {
    calls: [],
    isClaimed: () => claimed,
    registerApp(input) {
      if (options.failWith !== undefined) throw options.failWith;
      this.calls.push(input);
      return { status: claimed ? "delivered" : "queued", deliveries: claimed ? 1 : 0 };
    },
  };
}

const host = globalThis as unknown as DrawerHost;

function installBridge(bridge: FakeBridge): FakeBridge {
  host[BRIDGE_SYMBOL] = bridge;
  host[BRIDGE_ALIAS] = bridge;
  return bridge;
}

test.afterEach(() => {
  delete host[BRIDGE_SYMBOL];
  delete host[BRIDGE_ALIAS];
});

type Handler = (event: unknown, ctx: ExtensionContext) => void;

/** A fake host: only the members this extension really uses (`registerTool`, `on`). */
function makeHost(options: { readonly withEvents?: boolean } = {}) {
  const tools: SimulatorToolDefinition[] = [];
  const handlers = new Map<string, Handler>();
  const api: ExtensionApi = {
    registerTool(tool: SimulatorToolDefinition) {
      tools.push(tool);
    },
    ...(options.withEvents === false
      ? {}
      : {
          on(event: "session_start", handler: Handler) {
            handlers.set(event, handler);
          },
        }),
  };
  return { api, tools, handlers };
}

function makeContext(): { ctx: ExtensionContext; notify: { calls: (readonly [string, string | undefined])[] } } {
  const calls: (readonly [string, string | undefined])[] = [];
  const ctx: ExtensionContext = {
    ui: {
      notify(message: string, type?: "info" | "warning" | "error") {
        calls.push([message, type]);
      },
    },
  };
  return { ctx, notify: { calls } };
}

async function fire(handlers: ReadonlyMap<string, Handler>, event: "session_start"): Promise<ReturnType<typeof makeContext>> {
  const fired = makeContext();
  const handler = handlers.get(event);
  assert.ok(handler !== undefined, `no ${event} handler: the drawer's check phase is missing`);
  handler({ type: event }, fired.ctx);
  return fired;
}

/** The single manifest handed over (0 = never queued, more than 1 = idempotence broke). */
function singleCall(bridge: FakeBridge): ManifestInput {
  assert.equal(bridge.calls.length, 1, "the App must be queued exactly once");
  const call = bridge.calls[0];
  assert.ok(call !== undefined, "the bridge recorded no manifest");
  return call;
}

test("phase 1 queues the App as soon as the bridge is present, without a session", () => {
  const bridge = installBridge(makeBridge({ claimed: true }));
  const { api, tools } = makeHost();
  piWorkflowSimulatorExtension(api);
  // The App advertises the definitions' own names: measured against what was registered,
  // so a renamed tool cannot drift away from the shelf.
  assert.deepEqual(
    singleCall(bridge).tools,
    tools.map((tool) => tool.name),
    "the App's tool list must be the registered definitions' names",
  );
});

test("the manifest is the ADR #11 group with guardPolicy off and a keyword set", () => {
  const bridge = installBridge(makeBridge());
  piWorkflowSimulatorExtension(makeHost().api);
  const manifest = singleCall(bridge);
  assert.equal(manifest.id, "workflow-simulator");
  assert.equal(manifest.group, "日志与工作流");
  // No domain constitution travels with this App, so ADR #11's default policy applies.
  assert.equal(manifest.guardPolicy, "off");
  assert.equal(manifest.title?.length !== 0, true, "a title is required by the drawer");
  assert.equal(typeof manifest.summary, "string");
  assert.ok((manifest.keywords ?? []).length > 0, "the drawer searches on keywords");
  assert.equal(manifest.mustReadRules, undefined, "this App carries no must-read rules");
});

test("skills point at the manual that already exists (absolute, on disk, no SKILL.md shell)", () => {
  const bridge = installBridge(makeBridge());
  piWorkflowSimulatorExtension(makeHost().api);
  const skills = singleCall(bridge).skills ?? [];
  assert.equal(skills.length, 1, "exactly one manual reference");
  const skill = skills[0];
  assert.ok(skill !== undefined, "skills[0] is missing");
  assert.equal(skill.name, "workflow-simulator");
  const path = String(skill.path);
  assert.equal(isAbsolute(path), true, `skills[0].path must be absolute, saw ${path}`);
  assert.equal(path.endsWith(join("docs", "agents", "workflow-simulator.md")), true, `unexpected manual path ${path}`);
  assert.equal(existsSync(path), true, `the advertised manual does not exist: ${path}`);
  assert.equal(path.includes(`${sep}skills${sep}`), false, "ADR #20 decision 4: no SKILL.md shell is created");
});

test("session_start is the check phase and is idempotent per bridge object", async () => {
  const bridge = installBridge(makeBridge({ claimed: true }));
  const { api, handlers } = makeHost();
  piWorkflowSimulatorExtension(api);
  assert.equal(handlers.has("session_start"), true, "the check phase must be registered");
  await fire(handlers, "session_start");
  await fire(handlers, "session_start");
  // Two sessions, one enqueue: a duplicate would force the drawer to arbitrate the id.
  assert.equal(bridge.calls.length, 1, "the same bridge must be queued into exactly once");
});

test("a reloaded drawer (a new bridge) is queued into once more", async () => {
  const first = installBridge(makeBridge({ claimed: true }));
  const { api, handlers } = makeHost();
  piWorkflowSimulatorExtension(api);
  assert.equal(first.calls.length, 1);
  const second = makeBridge({ claimed: true });
  installBridge(second);
  await fire(handlers, "session_start");
  assert.equal(second.calls.length, 1, "a new bridge state must receive this extension's manifest");
});

test("the tools are registered even when the drawer is absent (no locking, no exception)", () => {
  const { api, tools } = makeHost();
  assert.doesNotThrow(() => {
    piWorkflowSimulatorExtension(api);
  }, "a missing drawer must not break extension load");
  assert.deepEqual(
    tools.map((tool) => tool.name),
    ["simulate_workflow", "validate_workflow_scenario"],
    "discovery is the drawer's job; an explicitly named call must keep working",
  );
});

test('unclaimed drawer => notify(..., "error") naming the plugin and the drawer', async () => {
  installBridge(makeBridge({ claimed: false }));
  const { api, handlers } = makeHost();
  piWorkflowSimulatorExtension(api);
  const { notify } = await fire(handlers, "session_start");
  assert.equal(notify.calls.length, 1, "exactly one notification");
  const [message, level] = notify.calls[0] ?? ["", undefined];
  assert.equal(level, "error");
  assert.match(message, /pi-workflow-simulator/u);
  assert.match(message, /pi-app-drawer|抽屉/u);
});

test('absent bridge => notify(..., "error") rather than a silent downgrade', async () => {
  const { api, handlers } = makeHost();
  piWorkflowSimulatorExtension(api);
  const { notify } = await fire(handlers, "session_start");
  assert.equal(notify.calls.length, 1);
  const [message, level] = notify.calls[0] ?? ["", undefined];
  assert.equal(level, "error");
  assert.match(message, /pi-app-drawer/u);
});

test('a rejected manifest => notify(..., "error") naming the reason, never swallowed', async () => {
  installBridge(makeBridge({ claimed: true, failWith: new Error("AppManifest 不合法：id") }));
  const { api, handlers } = makeHost();
  piWorkflowSimulatorExtension(api);
  const { notify } = await fire(handlers, "session_start");
  assert.equal(notify.calls.length, 1);
  const [message, level] = notify.calls[0] ?? ["", undefined];
  assert.equal(level, "error");
  assert.match(message, /AppManifest 不合法/u);
});

test("a claimed drawer with no problem says nothing (no noise on a healthy session)", async () => {
  installBridge(makeBridge({ claimed: true }));
  const { api, handlers } = makeHost();
  piWorkflowSimulatorExtension(api);
  const { notify } = await fire(handlers, "session_start");
  assert.deepEqual(notify.calls, [], "a healthy drawer must not notify");
});

test("no before_agent_start handler: the App never returns to the system prompt", () => {
  installBridge(makeBridge());
  const { api, handlers } = makeHost();
  piWorkflowSimulatorExtension(api);
  assert.deepEqual([...handlers.keys()], ["session_start"], "decision 2 forbids the before_agent_start fallback");
});
