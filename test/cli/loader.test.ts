import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SCENARIO_MODULE_EXTENSIONS, loadScenarioModule, readScenarioContext } from "../../src/cli/index.ts";
import { DEMO_PASS_SCENARIO } from "./fixtures/index.ts";

/**
 * The one declared scenario loader (pi-workflow-simulator#20 item 2).
 *
 * Fail-closed is the whole contract: only an absolute path to an existing regular
 * module file is loaded, and every refusal is a `scenario` preflight error (exit 2)
 * rather than a crash, a package resolution or a silent success.
 */
const TMP_BASE = "/mnt/tmp";

test("only an absolute path to an existing module file is loaded", async () => {
  const root = mkdtempSync(join(TMP_BASE, "pws-loader-"));
  try {
    const directory = join(root, "scenario-dir.ts");
    mkdirSync(directory);
    const textFile = join(root, "scenario.txt");
    writeFileSync(textFile, "export default {};\n");
    const cases: readonly { readonly path: string; readonly message: RegExp }[] = [
      { path: "", message: /non-empty absolute path/u },
      { path: "scenario.ts", message: /must be absolute/u },
      { path: "pi-subagents", message: /must be absolute/u },
      { path: join(root, "missing.ts"), message: /does not exist/u },
      { path: directory, message: /not a regular file/u },
      { path: textFile, message: /must end in/u },
    ];
    for (const { path, message } of cases) {
      const loaded = await loadScenarioModule(path);
      assert.equal(loaded.ok, false, path);
      if (!loaded.ok) {
        assert.equal(loaded.error.kind, "scenario");
        assert.match(loaded.error.message, message);
      }
    }
    assert.deepEqual([...SCENARIO_MODULE_EXTENSIONS], [".ts", ".js", ".mjs"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a real scenario module on disk is imported, default export included", async () => {
  const loaded = await loadScenarioModule(DEMO_PASS_SCENARIO);
  assert.equal(loaded.ok, true);
  if (!loaded.ok) return;
  const definition = (loaded.namespace as { readonly default?: { readonly target?: { readonly sha256?: unknown } } }).default;
  assert.match(String(definition?.target?.sha256 ?? ""), /^[0-9a-f]{64}$/u);
});

test("a module that throws while loading is a scenario refusal, not a crash", async () => {
  const root = mkdtempSync(join(TMP_BASE, "pws-loader-throw-"));
  try {
    const broken = join(root, "broken.ts");
    writeFileSync(broken, "throw new Error(\"boom at import time\");\n");
    const loaded = await loadScenarioModule(broken);
    assert.equal(loaded.ok, false);
    if (!loaded.ok) assert.match(loaded.error.message, /boom at import time/u);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the scenario's own context is read strictly and never guesses a cwd", () => {
  assert.deepEqual(readScenarioContext(undefined), { ok: true, cwd: null });
  assert.deepEqual(readScenarioContext({ default: {} }), { ok: true, cwd: null });
  assert.deepEqual(readScenarioContext({ default: { context: {} } }), { ok: true, cwd: null });
  assert.deepEqual(readScenarioContext({ default: { context: { cwd: "/abs/project" } } }), { ok: true, cwd: "/abs/project" });

  const relative = readScenarioContext({ default: { context: { cwd: "project" } } });
  assert.equal(relative.ok, false);
  if (!relative.ok) {
    assert.equal(relative.error.kind, "scenario");
    assert.match(relative.error.message, /context\.cwd must be an absolute path/u);
  }
  const notAnObject = readScenarioContext({ default: { context: "project" } });
  assert.equal(notAnObject.ok, false);
  if (!notAnObject.ok) assert.match(notAnObject.error.message, /context must be an object/u);
});
