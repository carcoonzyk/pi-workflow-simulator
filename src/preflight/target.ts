import { readFileSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { sha256Bytes } from "../vendor/manifest.ts";

/**
 * Target identity for the preflight (lane A3, pi-workflow-simulator#14).
 *
 * The target is the untouched workflow script the scenario names. Its identity is
 * the pair (absolute path, sha256 of the bytes) - design #3: the digest binds the
 * simulation input, so a changed script cannot be simulated under an old
 * scenario's evidence.
 *
 * The digest is computed over the *bytes on disk*, not over a decoded string, so
 * a line-ending or encoding change is a different target rather than a silent
 * match.
 */
export class TargetReadError extends Error {
  readonly targetPath: string;

  constructor(targetPath: string, message: string) {
    super(`target could not be read at ${targetPath}: ${message}`);
    this.name = "TargetReadError";
    this.targetPath = targetPath;
  }
}

export interface ReadTarget {
  /** Absolute path the scenario's `target.path` resolved to. */
  readonly path: string;
  /** Lowercase sha256 of the bytes actually on disk. */
  readonly sha256: string;
  /** The same bytes as text, for the vendored validator. */
  readonly script: string;
}

/** `target.path` is resolved against the scenario file's directory (design #3). */
export function resolveTargetPath(scenarioPath: string, targetPath: string): string {
  return isAbsolute(targetPath) ? targetPath : resolve(dirname(scenarioPath), targetPath);
}

export function readTarget(targetPath: string): ReadTarget {
  let bytes: Buffer;
  try {
    bytes = readFileSync(targetPath);
  } catch (error) {
    throw new TargetReadError(targetPath, error instanceof Error ? error.message : String(error));
  }
  return { path: targetPath, sha256: sha256Bytes(bytes), script: bytes.toString("utf8") };
}
