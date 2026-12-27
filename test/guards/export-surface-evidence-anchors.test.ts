import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { REPO_ROOT } from "../fixtures/export-surface/harness.ts";

/**
 * Evidence-anchor guard (pi-workflow-simulator#94 fix round 1, review B1/E7).
 *
 * Every reviewed classification carries prose evidence that names a place:
 * `src/catalog/index.ts:20 re-exports catalogIndexScript from ./command.ts`. The
 * census cannot check those anchors - `STALE_EXCEPTION` matches an identity, never a
 * line - so an anchor can rot silently while the gate stays green. #94 did exactly
 * that: the wave deleted two names above `catalogIndexScript`, the anchor was moved
 * to `:21`, and `:21` is `runCatalogIndexCommand`.
 *
 * The rule here is deliberately narrow and prose-independent: when the evidence text
 * names a **code identifier** (camelCase / SCREAMING_CASE / dotted, i.e. a token that
 * is not ordinary English), that identifier must appear on the cited line. Anchors
 * that name only prose or only a path (`src/index.ts:6 export * from ...`) are
 * checked for existence and range, not for a token.
 */
const REGISTRY = join(REPO_ROOT, "config", "export-surface");

interface Entry {
  readonly identity: string;
  readonly evidence?: readonly string[];
}

interface Manifest {
  readonly vendorParity?: readonly { readonly evidence: readonly string[] }[];
}

/** `<path>:<line> <text>` - the anchor shape every reviewed record uses. */
const ANCHOR = /^(?<file>[^\s:]+):(?<line>\d+)\s+(?<text>.+)$/u;

/** A token that reads as code, not as English: it has an uppercase letter or a `_`. */
const CODE_TOKEN = /[A-Za-z_$][A-Za-z0-9_$]*/gu;

function readJson<T>(file: string): T {
  return JSON.parse(readFileSync(join(REGISTRY, file), "utf8")) as T;
}

function evidenceOf(): { where: string; text: string }[] {
  const out: { where: string; text: string }[] = [];
  for (const file of ["exceptions.json", "public-contract.json"]) {
    const entries = readJson<{ entries: Entry[] }>(file).entries;
    for (const entry of entries) {
      for (const text of entry.evidence ?? []) out.push({ where: entry.identity + " (" + file + ")", text });
    }
  }
  for (const parity of readJson<Manifest>("manifest.json").vendorParity ?? []) {
    for (const text of parity.evidence) out.push({ where: "manifest.vendorParity", text });
  }
  return out;
}

function codeTokens(text: string): string[] {
  return [...new Set(text.match(CODE_TOKEN) ?? [])].filter((token) => {
    if (token.length < 3) return false;
    // A bare English word has no uppercase letter and no underscore; those are the
    // tokens whose absence from the line says nothing about the anchor.
    return /[A-Z_]/u.test(token) || token.includes(".");
  });
}

test("every evidence anchor resolves to a real file and an existing line", () => {
  const problems: string[] = [];
  for (const { where, text } of evidenceOf()) {
    const match = ANCHOR.exec(text);
    if (match === null) continue;
    const path = match.groups?.file ?? "";
    const line = Number(match.groups?.line ?? "0");
    const file = join(REPO_ROOT, path);
    if (!existsSync(file)) {
      problems.push(where + ": cites a file that does not exist: " + path);
      continue;
    }
    const lines = readFileSync(file, "utf8").split("\n");
    if (line < 1 || line > lines.length) problems.push(where + ": cites " + path + ":" + String(line) + " but the file has " + String(lines.length) + " lines");
  }
  assert.deepEqual(problems, [], "an evidence anchor must point at a line that exists");
});

test("every evidence anchor that names a code identifier lands on a line that contains it", () => {
  const problems: string[] = [];
  for (const { where, text } of evidenceOf()) {
    const match = ANCHOR.exec(text);
    if (match === null) continue;
    const path = match.groups?.file ?? "";
    const line = Number(match.groups?.line ?? "0");
    const file = join(REPO_ROOT, path);
    if (!existsSync(file)) continue; // the existence test owns that failure
    const lines = readFileSync(file, "utf8").split("\n");
    const cited = lines[line - 1];
    if (cited === undefined) continue;
    const tokens = codeTokens(match.groups?.text ?? "");
    if (tokens.length === 0) continue;
    if (tokens.some((token) => cited.includes(token))) continue;
    problems.push(
      where + ": " + path + ":" + String(line) + " does not mention " + tokens.join("/") + " - cited line is " + JSON.stringify(cited.trim()),
    );
  }
  assert.deepEqual(problems, [], "an evidence anchor must name a symbol that is actually on the cited line");
});
