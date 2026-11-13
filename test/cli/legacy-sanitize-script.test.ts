import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runSanitizeCli } from "../../src/cli/sanitize/run.ts";
import { runCli } from "../../src/cli/index.ts";
import { DRAFT_SINGLE, PINNED_NOW, PINNED_RUN_ID, makeV2Fixture } from "../report/v2-fixtures.ts";

/**
 * The retired ReportV1 sanitizer, isolated (pi-workflow-simulator#68 item 4; #44
 * Resolution section 4).
 *
 * Three facts are load-bearing, and each gets its own assertion:
 *
 * 1. **it still works, byte for byte.** \`test/fixtures/legacy-sanitize/report.json\` is
 *    a report the *product itself* produced before the cutover, and the two files in
 *    \`expected/\` were written by the old in-process implementation
 *    (\`runSanitizeCli\`, commit before C5). The script must reproduce them exactly -
 *    "roughly the same export" would let the frozen policy drift silently;
 * 2. **it is isolated.** No \`src/**\` or \`dist/**\` file mentions it, and it imports
 *    nothing but \`node:\` builtins, so the frozen policy cannot be reached from the
 *    product and cannot depend on code the product is free to change;
 * 3. **the product refuses to do its job.** A ReportV1 input to the CLI is a named
 *    refusal that points at this script; only a ReportV2 export stays in the product.
 */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SCRIPT = join(ROOT, "scripts", "legacy", "sanitize-report-v1.mjs");
const SCRIPT_REL = "scripts/legacy/sanitize-report-v1.mjs";
const FIXTURE = join(ROOT, "test", "fixtures", "legacy-sanitize");
const TMP = "/mnt/tmp";
const SILENT = { write: () => undefined, writeError: () => undefined };

interface Run {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

function runScript(args: readonly string[]): Run {
  const result = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", timeout: 60_000 });
  assert.equal(result.error, undefined, "the script must be runnable: " + String(result.error));
  return { code: result.status ?? -1, stdout: result.stdout, stderr: result.stderr };
}

function tempDir(prefix: string): { readonly path: string; dispose(): void } {
  const path = mkdtempSync(join(TMP, prefix));
  return { path, dispose: () => rmSync(path, { recursive: true, force: true }) };
}

/** Every authored file under a directory, as repo-relative POSIX paths. */
function authoredFiles(dir: string): string[] {
  const found: string[] = [];
  if (!existsSync(dir)) return found;
  const visit = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (/\.(?:ts|js|mjs|cjs|json|md)$/u.test(entry.name)) found.push(path);
    }
  };
  visit(dir);
  return found;
}

test("the script reproduces the frozen ReportV1 export byte for byte", () => {
  const out = tempDir("pws-c5-legacy-out-");
  try {
    const run = runScript([join(FIXTURE, "report.json"), "--out", out.path]);
    assert.equal(run.code, 0, run.stderr);
    for (const [produced, expected] of [
      ["report.sanitized.json", join(FIXTURE, "expected", "report.sanitized.json")],
      ["removed-fields.md", join(FIXTURE, "expected", "removed-fields.md")],
    ] as const) {
      const actual = readFileSync(join(out.path, produced), "utf8");
      assert.equal(actual, readFileSync(expected, "utf8"), produced + " must be the frozen implementation's exact bytes");
    }
    // Non-vacuous: the fixture really exercises every policy, not one branch of it.
    const rows = readFileSync(join(out.path, "removed-fields.md"), "utf8").split("\n").filter((line) => line.startsWith("| "));
    const policies = ["local-path", "local-path-basename", "free-text-task"];
    for (const policy of policies) {
      assert.ok(rows.some((row) => row.includes("\`" + policy + "\`")), "the fixture must exercise the " + policy + " policy");
    }
  } finally {
    out.dispose();
  }
});

test("the script refuses the inputs it must, and never overwrites evidence", () => {
  const out = tempDir("pws-c5-legacy-refuse-");
  try {
    // A second run into the same directory: the old command refused to overwrite.
    assert.equal(runScript([join(FIXTURE, "report.json"), "--out", out.path]).code, 0);
    const again = runScript([join(FIXTURE, "report.json"), "--out", out.path]);
    assert.equal(again.code, 2, "an existing export is refused, not replaced");
    assert.match(again.stderr, /refusing to overwrite/u);

    // A sanitized export is not a report: re-exporting it must be refused by name.
    const nested = tempDir("pws-c5-legacy-nested-");
    try {
      const report = JSON.parse(readFileSync(join(out.path, "report.sanitized.json"), "utf8")) as Record<string, unknown>;
      const already = join(nested.path, "already.json");
      writeFileSync(already, JSON.stringify(report, null, 2) + "\n");
      const refused = runScript([already, "--out", join(nested.path, "export")]);
      assert.equal(refused.code, 2, "a shared copy cannot become evidence again");
      assert.match(refused.stderr, /not a ReportV1 report\.json/u);
    } finally {
      nested.dispose();
    }

    // A ReportV2 is the product's job, not the frozen script's.
    const v2 = join(out.path, "v2.json");
    writeFileSync(v2, JSON.stringify({ reportSchemaVersion: 2, scenario: {}, target: {} }) + "\n");
    const wrongVersion = runScript([v2, "--out", join(out.path, "v2")]);
    assert.equal(wrongVersion.code, 2);
    assert.match(wrongVersion.stderr, /reportSchemaVersion must be 1/u);

    // Argument rules are the old command's: absolute paths, an explicit --out.
    assert.equal(runScript(["relative.json", "--out", join(out.path, "x")]).code, 2);
    assert.equal(runScript([join(FIXTURE, "report.json")]).code, 2);
  } finally {
    out.dispose();
  }
});

test("the script imports nothing but node builtins, and the product never mentions it", () => {
  const source = readFileSync(SCRIPT, "utf8");
  const specifiers = [...source.matchAll(/from\s+"([^"]+)"/gu)].map((match) => match[1] as string);
  assert.ok(specifiers.length > 0, "the guard must actually find the import list");
  for (const specifier of specifiers) {
    assert.ok(specifier.startsWith("node:"), "the frozen policy may only use node builtins, saw " + specifier);
  }
  assert.equal(source.includes("import("), false, "a dynamic specifier would make the isolation unmeasurable");
  assert.equal(source.includes("createRequire"), false, "require() is another way back into the repository");

  // Isolation is about *loading*, not about mentioning: the product deliberately
  // tells a caller where the retired tool went, so "the string appears" is not the
  // defect. What must never appear is an edge - an import, a dynamic import or a
  // child-process spawn of it - in the authored tree or in the built package.
  const offenders = [...authoredFiles(join(ROOT, "src")), ...authoredFiles(join(ROOT, "dist"))].filter((path) => {
    const source = readFileSync(path, "utf8");
    return (
      /from\s+"[^"]*sanitize-report-v1/u.test(source) ||
      /import\(\s*["`][^"`]*sanitize-report-v1/u.test(source) ||
      /require\(\s*["`][^"`]*sanitize-report-v1/u.test(source) ||
      /(?:spawn|exec|execFile)\w*\([^)]*sanitize-report-v1/u.test(source)
    );
  });
  assert.deepEqual(
    offenders.map((path) => path.slice(ROOT.length + 1)),
    [],
    "no production file may load the legacy script: " + offenders.join(", "),
  );
});

test("the product refuses a ReportV1 and points at the frozen script", async () => {
  const out = tempDir("pws-c5-cli-v1-refusal-");
  let stderr = "";
  try {
    const result = await runSanitizeCli({
      argv: [join(FIXTURE, "report.json"), "--out", join(out.path, "export")],
      io: { write: () => undefined, writeError: (text) => { stderr += text; } },
    });
    assert.equal(result.exitCode, 2, "the CLI no longer exports ReportV1");
    assert.equal(existsSync(join(out.path, "export")), false, "a refused export writes nothing");
    assert.match(result.message, /legacy|ReportV1/u, "the refusal must say what happened: " + result.message);
    assert.ok(result.message.includes(SCRIPT_REL), "and it must name the script that still can: " + result.message);
    assert.equal(stderr.trim(), result.message, "what a shell reads is the same sentence the outcome carries");
  } finally {
    out.dispose();
  }
});

test("a ReportV2 export still belongs to the product", async () => {
  const fixture = makeV2Fixture();
  const out = tempDir("pws-c5-cli-v2-export-");
  try {
    fixture.base.write(DRAFT_SINGLE, fixture.base.single());
    const run = await runCli({
      argv: ["run", fixture.base.pathOf(DRAFT_SINGLE), "--cwd", fixture.base.cwd],
      env: {},
      homeDir: fixture.base.homeDir,
      runId: PINNED_RUN_ID,
      now: PINNED_NOW,
      packageRoot: fixture.packageRoot,
      io: SILENT,
    });
    assert.equal(run.exitCode, 0);
    assert.ok(run.outcome?.artifacts !== null && run.outcome?.artifacts !== undefined);
    const sanitized = await runSanitizeCli({ argv: [run.outcome.artifacts.reportPath, "--out", out.path], io: SILENT });
    assert.equal(sanitized.exitCode, 0, sanitized.message);
    assert.equal(existsSync(join(out.path, "report.sanitized.json")), true);
  } finally {
    out.dispose();
    fixture.dispose();
  }
});

test("the packaged file list cannot contain the script", () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { readonly files?: readonly string[] };
  const files = pkg.files ?? [];
  assert.deepEqual(files, ["dist", "schemas/v2", "scenarios/catalog", "README.md", "CHANGELOG.md", "LICENSE"]);
  assert.equal(files.some((entry) => entry.startsWith("scripts")), false, "scripts/ is outside the published file list by construction");
  assert.equal(existsSync(join(ROOT, SCRIPT_REL)), true);
});
