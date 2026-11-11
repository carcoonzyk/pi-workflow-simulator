import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { isAbsolute } from "node:path";
import { validationIssue, type ValidationIssue } from "./issues.ts";

/**
 * The single byte snapshot of one scenario file (identity #42 section 2).
 *
 * One `readFileSync` produces the bytes; sha256, UTF-8 decoding and every later
 * stage consume that same buffer, so a file changing mid-run can only affect the
 * next run. Nothing here parses or interprets: a BOM and invalid UTF-8 are
 * refused *before* decoding, because `Buffer.toString("utf8")` would silently
 * replace them and hand a different document to the schema.
 */
export interface ScenarioByteSnapshot {
  /** realpath of the file: symlink/alias spellings collapse to one identity. */
  readonly path: string;
  readonly bytes: Uint8Array;
  readonly sha256: string;
  readonly text: string;
}

export type ScenarioSnapshotResult =
  | { readonly ok: true; readonly snapshot: ScenarioByteSnapshot }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] };

const UTF8_BOM = [0xef, 0xbb, 0xbf] as const;
const UTF16_BOMS = [
  [0xfe, 0xff],
  [0xff, 0xfe],
] as const;

const UTF8_DECODER = new TextDecoder("utf-8", { fatal: true });

function isAbsoluteInput(path: unknown): path is string {
  return typeof path === "string" && path.trim().length > 0 && isAbsolute(path);
}

function startsWith(bytes: Uint8Array, prefix: readonly number[]): boolean {
  if (bytes.length < prefix.length) return false;
  return prefix.every((byte, index) => bytes[index] === byte);
}

function refusal(issue: ValidationIssue): ScenarioSnapshotResult {
  return { ok: false, issues: [issue] };
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function readScenarioSnapshot(path: unknown): ScenarioSnapshotResult {
  if (!isAbsoluteInput(path)) {
    return refusal(validationIssue("invalid-path", `scenario path must be a non-empty absolute path, got ${JSON.stringify(path)}`, ""));
  }

  let realPath: string;
  try {
    realPath = realpathSync(path);
  } catch (error) {
    return refusal(validationIssue("unreadable-source", `cannot resolve scenario path ${JSON.stringify(path)}: ${describe(error)}`, ""));
  }

  let bytes: Uint8Array;
  try {
    bytes = readFileSync(realPath);
  } catch (error) {
    return refusal(validationIssue("unreadable-source", `cannot read scenario file ${JSON.stringify(realPath)}: ${describe(error)}`, ""));
  }

  if (startsWith(bytes, UTF8_BOM) || UTF16_BOMS.some((bom) => startsWith(bytes, bom))) {
    return refusal(
      validationIssue("byte-order-mark", "the file starts with a byte-order mark; JSON scenario bytes must be BOM-free UTF-8", "", {
        offset: 0,
        line: 1,
        column: 1,
      }),
    );
  }

  let text: string;
  try {
    text = UTF8_DECODER.decode(bytes);
  } catch (error) {
    return refusal(validationIssue("invalid-utf8", `the file is not valid UTF-8: ${describe(error)}`, ""));
  }

  return {
    ok: true,
    snapshot: { path: realPath, bytes, sha256: createHash("sha256").update(bytes).digest("hex"), text },
  };
}
