#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { ReleaseError, reportError, usageError } from "./lib/errors.mjs";
import { decodeUtf8, isBinary } from "./lib/sanitize.mjs";

const TOOL = "scan-public-tree";
const USAGE = `usage: node scripts/release/scan-public-tree.mjs [options]

  --root <dir>                tree to scan (default: cwd)
  --include-internal-tokens   also flag aether|livingmemory|pi-bookmark|pi-inject
  --json                      print the result as JSON
  --help                      print this text
`;
const SENSITIVE = /carcoonzyk|onedev\.test/g;
const INTERNAL = /aether|livingmemory|pi-bookmark|pi-inject/gi;
const OWNER_FIELD = /("owner"\s*:\s*")((?:\\.|[^"\\])*)(")/g;
const EXPORT_SURFACE_JSON = /^config\/export-surface\/(?:.*\/)?[^/]+\.json$/;

function parseArgs(argv) {
  const options = { root: process.cwd(), json: false, includeInternal: false };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === "--help" || token === "-h") return { help: true, options };
    if (token === "--json") {
      options.json = true;
      continue;
    }
    if (token === "--include-internal-tokens") {
      options.includeInternal = true;
      continue;
    }
    if (token === "--root" || token.startsWith("--root=")) {
      const value = token === "--root" ? argv[index + 1] : token.slice("--root=".length);
      if (value === undefined || value.startsWith("--")) throw usageError(TOOL, "--root needs a value");
      options.root = value;
      if (token === "--root") index += 1;
      continue;
    }
    throw usageError(TOOL, `unknown option ${JSON.stringify(token)}`);
  }
  return { help: false, options };
}

function walk(root, directory, out) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === ".git" || entry.name === "node_modules") continue;
    const absolute = join(directory, entry.name);
    if (entry.isDirectory()) {
      const rel = relative(root, absolute).split(sep).join("/");
      if (rel === "scripts/release") out.push(`${rel}/`);
      else walk(root, absolute, out);
    } else if (entry.isFile()) out.push(relative(root, absolute).split(sep).join("/"));
  }
}

function maskOwnerField(text) {
  return text.replace(OWNER_FIELD, (_match, prefix, value, suffix) => `${prefix}${" ".repeat(value.length)}${suffix}`);
}

function firstLineOf(text, needle) {
  const index = text.indexOf(needle);
  if (index === -1) return null;
  return text.slice(0, index).split("\n").length;
}

function scanFile(root, rel, includeInternal) {
  const issues = [];
  if (rel === "scripts/release" || rel === "scripts/release/" || rel.startsWith("scripts/release/")) {
    const path = rel === "scripts/release/" ? "scripts/release" : rel;
    issues.push({ code: "release-script-present", path, message: "scripts/release must not be in the public tree" });
    if (rel === "scripts/release/") return issues;
  }
  if (/carcoonzyk|onedev\.test/.test(rel)) {
    issues.push({ code: "sensitive-path", path: rel, message: "public path contains a sensitive token" });
  }
  const buffer = readFileSync(join(root, ...rel.split("/")));
  if (isBinary(buffer)) return issues;
  const text = decodeUtf8(buffer);
  if (text === null) return issues;
  if (rel !== ".gitignore" && text.includes("scripts/release")) {
    issues.push({
      code: "release-script-referenced",
      path: rel,
      line: firstLineOf(text, "scripts/release"),
      message: "public file references scripts/release",
    });
  }
  if (rel !== "LICENSE") {
    const scannable = EXPORT_SURFACE_JSON.test(rel) ? maskOwnerField(text) : text;
    scannable.split("\n").forEach((line, index) => {
      const sensitive = [...new Set([...line.matchAll(SENSITIVE)].map((match) => match[0]))];
      if (sensitive.length > 0) {
        issues.push({ code: "sensitive-token", path: rel, line: index + 1, message: sensitive.join(", ") });
      }
      if (includeInternal) {
        const internal = [...new Set([...line.matchAll(INTERNAL)].map((match) => match[0]))];
        if (internal.length > 0) {
          issues.push({ code: "internal-token", path: rel, line: index + 1, message: internal.join(", ") });
        }
      }
    });
  }
  return issues;
}

function scanTree(root, includeInternal) {
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    throw new ReleaseError("root-not-found", `scan root ${root} is not a directory`);
  }
  const files = [];
  walk(root, root, files);
  files.sort();
  const issues = [];
  for (const rel of files) issues.push(...scanFile(root, rel, includeInternal));
  return { root, scanned: files.length, issues };
}

function main() {
  try {
    const { help, options } = parseArgs(process.argv.slice(2));
    if (help) {
      process.stdout.write(`${USAGE}\n`);
      return;
    }
    const root = resolve(options.root);
    const report = scanTree(root, options.includeInternal);
    if (options.json) {
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    } else {
      for (const issue of report.issues) {
        const line = issue.line === undefined ? "" : `:${issue.line}`;
        process.stdout.write(`${issue.code} ${issue.path}${line} — ${issue.message}\n`);
      }
      process.stdout.write(
        `scan-public-tree: ${report.issues.length === 0 ? "ok" : "refused"} (${report.scanned} files, ${report.issues.length} issues)\n`,
      );
    }
    if (report.issues.length > 0) process.exitCode = 1;
  } catch (error) {
    process.exitCode = reportError(TOOL, error);
  }
}

main();
