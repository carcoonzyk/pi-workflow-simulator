/**
 * Which execution path an input path belongs to (delivery contract #45 section 4;
 * hard cutover pi-workflow-simulator#68 item 2).
 *
 * There are exactly two answers now, and the second one is a refusal rather than a
 * route: a path is either a JSON v2 document (`.scenario.json` / `.pack.json`), or it
 * is unsupported and gets a **named** refusal (`scenario.unsupported-format`, exit 2)
 * that carries the suffix it actually had.
 *
 * The dispatch used to be "JSON, else the legacy module loader", which made every
 * unlisted extension fall through a default branch. That is how a `.yaml` path
 * reached a loader that named the three module extensions it accepted: the refusal
 * was real, but it belonged to a mechanism that is gone. A default branch here would
 * be the same defect one level up, so the census is closed (see
 * `test/cli/unsupported-format.test.ts`).
 *
 * `UNSUPPORTED_FORMAT_CODE` is the stable name a caller matches on. It is repeated in
 * the message on purpose: the code is what a program reads, the sentence is what a
 * shell shows, and both must name the thing that was refused.
 */
import { extname } from "node:path";
import { validationIssue, type ValidationIssue } from "../scenario/json/issues.ts";

export const JSON_SCENARIO_SUFFIX = ".scenario.json";
export const JSON_PACK_SUFFIX = ".pack.json";

/** The complete set of extensions the product reads a scenario from. */
export const JSON_SCENARIO_SUFFIXES = [JSON_SCENARIO_SUFFIX, JSON_PACK_SUFFIX] as const;

/** Stable refusal name (pi-workflow-simulator#68 item 2). */
export const UNSUPPORTED_FORMAT_CODE = "scenario.unsupported-format";

export type SourceKind = "json" | "unsupported";

/** Extension dispatch; the JSON suffixes are checked first because `.mjs` ends with `.js`. */
export function sourceKindOf(path: string): SourceKind {
  const lower = path.toLowerCase();
  return lower.endsWith(JSON_SCENARIO_SUFFIX) || lower.endsWith(JSON_PACK_SUFFIX) ? "json" : "unsupported";
}

/** The suffix as a human should read it: `".ts"`, or "no extension" for `/a/b`. */
function suffixOf(path: string): string {
  const suffix = extname(path);
  return suffix === "" ? "no extension" : JSON.stringify(suffix);
}

/**
 * One located refusal for a path the product no longer reads.
 *
 * The pointer is the document root because there is no document: nothing was read,
 * so a pointer into it would be an invention.
 */
export function unsupportedFormatIssue(path: string): ValidationIssue {
  return validationIssue(
    "unsupported-format",
    `${UNSUPPORTED_FORMAT_CODE}: ${JSON.stringify(path)} is ${suffixOf(path)}, and this build reads scenarios only from ${JSON_SCENARIO_SUFFIXES.join(" / ")} or --catalog-id; scenario modules are never executed (pi-workflow-simulator#68)`,
    "",
  );
}
