#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "..", "..");
const TMP_ROOT = "/mnt/tmp";

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    timeout: 300_000,
    ...options,
  });
  if (result.error !== undefined) throw result.error;
  return result;
}

function parseArgs(argv) {
  const options = { ref: "HEAD", keep: false };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === "--ref") {
      const value = argv[index + 1];
      if (value === undefined) throw new Error("--ref needs a value");
      options.ref = value;
      index += 1;
    } else if (token === "--keep") {
      options.keep = true;
    } else if (token === "--help" || token === "-h") {
      process.stdout.write("usage: node scripts/release/self-test.mjs [--ref <ref>] [--keep]\n");
      process.exit(0);
    } else {
      throw new Error(`unknown option ${JSON.stringify(token)}`);
    }
  }
  return options;
}

function fail(message) {
  throw new Error(message);
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  mkdirSync(TMP_ROOT, { recursive: true });
  const scratch = mkdtempSync(join(TMP_ROOT, "wfsim-release-selftest-"));
  const outA = join(scratch, "public-a");
  const outB = join(scratch, "public-b");
  try {
    const buildArgs = (out) => [join(HERE, "build-public-tree.mjs"), "--repo", REPO_ROOT, "--ref", options.ref, "--out", out, "--json"];
    const first = run(process.execPath, buildArgs(outA), { cwd: REPO_ROOT });
    if (first.status !== 0) fail(`first build failed: ${first.stderr || first.stdout}`);
    const firstResult = JSON.parse(first.stdout);
    const second = run(process.execPath, buildArgs(outB), { cwd: REPO_ROOT });
    if (second.status !== 0) fail(`second build failed: ${second.stderr || second.stdout}`);
    const secondResult = JSON.parse(second.stdout);
    process.stdout.write(`self-test: build run 1 treeSha=${firstResult.treeSha}\n`);
    process.stdout.write(`self-test: build run 2 treeSha=${secondResult.treeSha}\n`);
    if (firstResult.treeSha !== secondResult.treeSha) fail("two builds over the same ref produced different tree shas");
    if (firstResult.commitSha !== secondResult.commitSha) fail("two builds produced different commit shas");
    process.stdout.write("self-test: two-run same-sha OK\n");

    const scan = run(
      process.execPath,
      [join(HERE, "scan-public-tree.mjs"), "--root", outA, "--json"],
      { cwd: REPO_ROOT },
    );
    if (scan.status !== 0) fail(`rescan failed: ${scan.stdout || scan.stderr}`);
    const scanReport = JSON.parse(scan.stdout);
    if (scanReport.issues.length !== 0) fail(`rescan reported ${scanReport.issues.length} issue(s)`);
    process.stdout.write(`self-test: rescan OK (${scanReport.scanned} files, 0 issues)\n`);

    const install = run("npm", ["ci", "--silent"], { cwd: outA });
    if (install.status !== 0) fail(`npm ci in the public tree failed: ${install.stdout || install.stderr}`);
    process.stdout.write("self-test: public-tree npm ci OK\n");

    const catalog = run("npm", ["run", "catalog:check"], { cwd: outA });
    if (catalog.status !== 0) fail(`catalog:check failed: ${catalog.stdout || catalog.stderr}`);
    const line = `${catalog.stdout ?? ""}`.trim().split("\n").pop();
    process.stdout.write(`self-test: catalog:check OK (${line})\n`);
    process.stdout.write("self-test: PASS\n");
  } finally {
    if (!options.keep) rmSync(scratch, { recursive: true, force: true });
    else process.stdout.write(`self-test: kept ${scratch}\n`);
  }
}

try {
  main();
} catch (error) {
  process.stderr.write(`self-test: FAIL: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
