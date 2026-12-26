/**
 * Where the published catalog lives (lane A4, ticket #53).
 *
 * The path is derived from *this module's own location* instead of the process cwd:
 * `src/catalog/paths.ts` and `dist/catalog/paths.js` are both two levels below the
 * package root, so one expression is correct in development and in a packed install.
 * Using the shell's cwd would make `catalogId` mean something different depending on
 * who invoked the CLI, which is exactly what the run-cwd rule forbids elsewhere.
 */
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CATALOG_INDEX_FILE, CATALOG_SUBDIR } from "./types.ts";

/** Absolute package root, derived from the module URL (src and dist agree). */
export const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** The catalog directory of a package root. */
export function catalogRootFor(packageRoot: string): string {
  return join(packageRoot, CATALOG_SUBDIR);
}

/** The one place the index file name is joined onto the catalog directory. */
export function catalogIndexPathFor(packageRoot: string): string {
  return join(catalogRootFor(packageRoot), CATALOG_INDEX_FILE);
}
