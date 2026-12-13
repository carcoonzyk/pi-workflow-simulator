import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { scanSource } from "../guards/dispatch-scanner.ts";

/**
 * The bin launcher and the package manifest (pi-workflow-simulator#20 item 2).
 *
 * The launcher sits outside `src/`, which means the no-real-dispatch guard's domain
 * does not reach it. Instead of leaving that hole implicit, the same AST scanner is
 * pointed at `bin/` here: the launcher may import the CLI and nothing else, and the
 * whole directory must scan clean.
 */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const BIN_DIR = join(ROOT, "bin");

test("bin/ scans clean: the launcher imports the CLI and holds no dispatch surface", () => {
  const files = readdirSync(BIN_DIR).filter((name) => name.endsWith(".mjs") || name.endsWith(".js") || name.endsWith(".ts"));
  assert.deepEqual(files, ["pi-workflow-simulator.mjs"], "one launcher, measured rather than assumed");
  for (const file of files) {
    const source = readFileSync(join(BIN_DIR, file), "utf8");
    assert.deepEqual(scanSource(source, `bin/${file}`), [], `bin/${file} must not reach a process, network or runtime import`);
    assert.match(source, /from "\.\.\/src\/cli\/index\.ts"/u, "the launcher delegates to the CLI");
    assert.equal(source.includes("import("), false, "the launcher holds no dynamic import; since #68 src/** has none at all");
    assert.ok(source.split("\n").length < 40, "a launcher that grows is logic that belongs in the CLI");
  }
});

test("package.json wires the bin and the extension entry to real files", () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
    readonly bin?: Record<string, string>;
    readonly pi?: { readonly extensions?: readonly string[] };
    readonly keywords?: readonly string[];
    readonly scripts?: Record<string, string>;
  };
  assert.equal(pkg.bin?.["pi-workflow-simulator"], "bin/pi-workflow-simulator.mjs");
  assert.equal(existsSync(join(ROOT, "bin/pi-workflow-simulator.mjs")), true);

  const extensions = pkg.pi?.extensions ?? [];
  assert.deepEqual(extensions, ["./dist"]);
  for (const entry of extensions) {
    assert.equal(existsSync(join(ROOT, entry, "index.js")), true, `${entry}/index.js must exist after the build gate`);
  }
  assert.ok((pkg.keywords ?? []).includes("pi-package"), "the package declares itself as a pi package");

  const testScript = pkg.scripts?.["test:unit"] ?? "";
  for (const lane of [
    "test/report/*.test.ts",
    // Lane A4 (#53): the catalog index tests are their own directory, so the gate
    // has to name it or they would only run by hand.
    "test/catalog/*.test.ts",
    // Lane B1 (#60): the draft writer keeps its own test directory, so the gate has
    // to name it or those legs would only ever run by hand.
    "test/drafts/*.test.ts",
    "test/cli/*.test.ts",
    "test/extension/*.test.ts",
    // 施工 B 的两条 lane 各自新增嵌套测试目录：预埋 glob，避免三条 lane 撞同一行。
    // A2 (#50) 的谓词测试目录当时只进了 test:unit、没进守卫数组（W6 合流复核的 N1），补齐。
    "test/predicates/*.test.ts",
    "test/lifecycle/*.test.ts",
    "test/dedupe/*.test.ts",
    "test/scenario/compile/*.test.ts",
    "test/scenario/json/*.test.ts",
  ]) {
    assert.ok(testScript.includes(lane), `${lane} must be in the gate, not only runnable by hand`);
  }
  assert.equal(pkg.scripts?.test, "npm run test:unit && npm run test:toolkit");
  assert.equal(pkg.scripts?.gate, "npm run build && npm run check && npm run check:surface && npm run test && npm run check:deep");
});
