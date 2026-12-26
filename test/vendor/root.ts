/**
 * Repository root for the vendor guards (pi-workflow-simulator#95).
 *
 * `src/vendor/manifest.ts` used to export its own path arithmetic so the suite could
 * ask for the root. That export had no product caller, so the root is derived here
 * instead: this file lives at `test/vendor/root.ts`, two levels under the repository
 * root, and the answer is independent of which test imports it.
 */
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function vendorRepoRoot(startDir: string = dirname(fileURLToPath(import.meta.url))): string {
  return resolve(startDir, "..", "..");
}
