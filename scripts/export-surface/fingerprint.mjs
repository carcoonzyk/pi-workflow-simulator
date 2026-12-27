/**
 * Input fingerprints (pi-workflow-simulator#91, mechanism ADR #89 section 5).
 *
 * The ledger classifies a *specific* measurement. If knip's version, the lockfile,
 * the knip/tsconfig configuration or the profile semantics move, the old
 * classification no longer describes the new population, and reporting the delta as
 * "new findings" would invite exactly the one-click regenerate that #89 forbids. So a
 * mismatch is CENSUS_INPUT_CHANGED and the run stops classifying.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { diagnostic } from "./errors.mjs";

/**
 * @param {string} text
 * @returns {string}
 */
function digest(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/**
 * Hash the declared input files. A declared-but-missing file is a mismatch: the
 * manifest promised to bind bytes that are no longer there.
 *
 * @param {{ root: string, files: readonly string[] }} options
 * @returns {{ ok: true, digests: Record<string, string> } | { ok: false, diagnostics: object[] }}
 */
export function fingerprintInputs({ root, files }) {
  /** @type {Record<string, string>} */
  const digests = {};
  /** @type {object[]} */
  const diagnostics = [];
  for (const file of files) {
    const absolute = join(root, file);
    if (!existsSync(absolute)) {
      diagnostics.push(
        diagnostic("CENSUS_INPUT_CHANGED", `declared input file is missing: ${file}`, { file, input: file }),
      );
      continue;
    }
    try {
      digests[file] = digest(readFileSync(absolute, "utf8"));
    } catch (error) {
      diagnostics.push(
        diagnostic("CENSUS_INPUT_CHANGED", `declared input file is unreadable: ${file}`, {
          file,
          input: file,
          reason: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }
  if (diagnostics.length > 0) return { ok: false, diagnostics };
  return { ok: true, digests };
}

/**
 * Compare a manifest's declared fingerprints with the ones just measured.
 *
 * @param {{
 *   declared: Record<string, string>,
 *   actual: Record<string, string>,
 *   declaredKnipVersion: string,
 *   actualKnipVersion: string,
 *   declaredCommandFingerprint: string,
 *   actualCommandFingerprint: string,
 * }} input
 * @returns {object[]}
 */
export function compareFingerprints(input) {
  /** @type {object[]} */
  const diagnostics = [];
  if (input.declaredKnipVersion !== input.actualKnipVersion) {
    diagnostics.push(
      diagnostic("CENSUS_INPUT_CHANGED", "knip version does not match the ledger manifest", {
        declared: input.declaredKnipVersion,
        actual: input.actualKnipVersion,
        hint: "upgrade with a fixed before/after commit and a three-way diff (#89 section 5)",
      }),
    );
  }
  if (input.declaredCommandFingerprint !== input.actualCommandFingerprint) {
    diagnostics.push(
      diagnostic("CENSUS_INPUT_CHANGED", "governed issue kinds or profile commands do not match the ledger manifest", {
        declared: input.declaredCommandFingerprint,
        actual: input.actualCommandFingerprint,
      }),
    );
  }
  const declaredFiles = Object.keys(input.declared).sort();
  for (const file of declaredFiles) {
    if (input.actual[file] === undefined) {
      diagnostics.push(diagnostic("CENSUS_INPUT_CHANGED", `input file is not measurable: ${file}`, { input: file }));
      continue;
    }
    if (input.declared[file] !== input.actual[file]) {
      diagnostics.push(
        diagnostic("CENSUS_INPUT_CHANGED", `input file changed since the ledger was frozen: ${file}`, {
          input: file,
          declared: input.declared[file],
          actual: input.actual[file],
        }),
      );
    }
  }
  // `actual` is measured over the declared set, so it can never contain an unbound file;
  // the entry separately refuses a manifest that does not bind package.json/knip.json.
  return diagnostics;
}
