#!/usr/bin/env node
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { reportError, usageError } from "./lib/errors.mjs";
import { buildPublicTree } from "./lib/public-tree.mjs";

const TOOL = "build-public-tree";
const HERE = dirname(fileURLToPath(import.meta.url));
const USAGE = `usage: node scripts/release/build-public-tree.mjs [options]

  --repo <dir>      source repository (default: cwd)
  --ref <ref>       source git ref (default: HEAD)
  --out <dir>       output directory for the single-commit public repo
                    (default: /mnt/tmp/wfsim-public-tree)
  --map <file>      explicit rename map (default: scripts/release/rename-map.json)
  --branch <name>   public branch name (default: source branch for a branch ref, else main)
  --json            print the result as JSON
  --help            print this text
`;

function parseArgs(argv) {
  const options = { ref: "HEAD", out: "/mnt/tmp/wfsim-public-tree", map: join(HERE, "rename-map.json"), repo: process.cwd() };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === "--help" || token === "-h") return { help: true, options };
    if (token === "--json") {
      options.json = true;
      continue;
    }
    const value = argv[index + 1];
    if (["--ref", "--out", "--map", "--branch", "--repo"].includes(token)) {
      if (value === undefined || value.startsWith("--")) throw usageError(TOOL, `${token} needs a value`);
      options[token.slice(2)] = value;
      index += 1;
      continue;
    }
    if (token.startsWith("--ref=")) {
      options.ref = token.slice("--ref=".length);
      continue;
    }
    if (token.startsWith("--out=")) {
      options.out = token.slice("--out=".length);
      continue;
    }
    if (token.startsWith("--map=")) {
      options.map = token.slice("--map=".length);
      continue;
    }
    if (token.startsWith("--branch=")) {
      options.branch = token.slice("--branch=".length);
      continue;
    }
    if (token.startsWith("--repo=")) {
      options.repo = token.slice("--repo=".length);
      continue;
    }
    throw usageError(TOOL, `unknown option ${JSON.stringify(token)}`);
  }
  return { help: false, options };
}

function main() {
  try {
    const { help, options } = parseArgs(process.argv.slice(2));
    if (help) {
      process.stdout.write(`${USAGE}\n`);
      return;
    }
    const repoRoot = resolve(options.repo);
    const result = buildPublicTree({
      repoRoot,
      ref: options.ref,
      outDir: options.out,
      mapPath: options.map,
      branch: options.branch,
    });
    if (options.json) {
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      return;
    }
    process.stdout.write(
      [
        `public tree written: ${result.outDir}`,
        `branch: ${result.branch}`,
        `source: ${result.sourceRef} (${result.sourceCommit})`,
        `date: ${result.date}`,
        `files: ${result.files}`,
        `treeSha: ${result.treeSha}`,
        `commitSha: ${result.commitSha}`,
        "",
      ].join("\n"),
    );
  } catch (error) {
    process.exitCode = reportError(TOOL, error);
  }
}

main();
