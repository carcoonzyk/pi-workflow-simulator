import { readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import { packageRootOf } from "../scenario/compile/path.ts";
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

/**
 * Resolves `target.path` to the file the run will read.
 *
 * A package-root-relative POSIX path (W9/oracle ruling, #38 comment 9655) resolves
 * against the package root when the scenario lives under one of the three profile
 * directories; an absolute path is returned unchanged; anything else keeps the
 * scenario-file-relative rule design #3 defined for the retired TS scenario
 * modules under scenarios/.
 *
 * The preflight and the validate command both call this, so a relative target can
 * never mean two different files depending on which entry point read it.
 * Containment, realpath and the regular-file check live in the compile-time
 * resolver (`scenario/compile/path.ts`); this function owns the shared spelling.
 */
export function resolveTargetPath(scenarioPath: string, targetPath: string): string {
  if (isAbsolute(targetPath)) return targetPath;
  const packageRoot = packageRootOf(scenarioPath);
  if (packageRoot === null) return resolve(dirname(scenarioPath), targetPath);
  return resolve(join(packageRoot, targetPath.split("/").join(sep)));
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
