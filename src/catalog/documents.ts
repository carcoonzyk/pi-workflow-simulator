/**
 * Which files under the published catalog are catalog documents (delivery contract
 * #45 section 3; lane B4, ticket #59).
 *
 * "A catalog document" is one definition, and both the builder and the runtime
 * verifier must agree on it: a file the builder indexes but the verifier cannot see
 * (or the other way round) would make an index that is simultaneously complete and
 * stale. The rule is therefore the loader's own `documentKindOf` - `.scenario.json`
 * and `.pack.json` - and never a file-name guess of this module's own.
 *
 * `catalog.index.json` itself, README files and staging fragments are *not*
 * documents: they are not simulatible, so they never get a row.
 */
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { documentKindOf } from "../scenario/compile/selection.ts";

/** Every catalog document below `catalogRoot`, recursively and sorted. */
export function catalogDocuments(catalogRoot: string): readonly string[] {
  const found: string[] = [];
  const visit = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const absolute = join(directory, entry.name);
      if (entry.isDirectory()) visit(absolute);
      else if (entry.isFile() && documentKindOf(absolute) !== null) found.push(absolute);
    }
  };
  visit(catalogRoot);
  return found.sort();
}
