/**
 * Catalog Index verification against the bytes it describes (lane B4, ticket #59).
 *
 * Delivery contract #45 section 3 makes the index a **discovery** index and requires
 * the runtime to re-check every row against the document it names; contract #43
 * section 2 adds the per-case row. This module is the build-time half of exactly
 * that check, and deliberately the *same* check: it reads the index on disk,
 * re-derives each row's identity through A3's compiler (the one `run` and `validate`
 * call) and hands it to `verifyCatalogSnapshot`. Nothing here owns a second notion of
 * "the reference a row promises".
 *
 * The four refusals this gate exists for:
 *
 * - a **duplicate** effective reference or a duplicated path+case (`duplicate-selector`);
 * - a **path** that is not a package-relative catalog path (`invalid-path`);
 * - a row whose document derives a different **meta** reference (`invalid-value`);
 * - a row whose registered **sha256** no longer describes the bytes (`invalid-value`).
 *
 * Coverage is checked in both directions, because a consistent index is not the same
 * as a complete one: a document published after the index was built is unaddressable
 * (`missing-required`), and a row naming an unpublished file dangles
 * (`unreadable-source`).
 *
 * Drafts are out of scope by construction - the domain is `scenarios/catalog` - so
 * editing a draft never invalidates the index and never needs a rebuild.
 */
import { existsSync, readFileSync } from "node:fs";
import { relative, sep } from "node:path";
import { compileScenarioCase } from "../scenario/compile/build.ts";
import { validationIssue, type ValidationIssue } from "../scenario/json/issues.ts";
import { catalogDocuments } from "./documents.ts";
import { parseCatalogIndex, resolveEntryPath } from "./document.ts";
import { catalogIndexPathFor, catalogRootFor } from "./paths.ts";
import { isPackPath } from "./types.ts";
import { verifyCatalogSnapshot } from "./verify.ts";

export interface CatalogIndexVerificationInput {
  readonly packageRoot: string;
}

export type CatalogIndexVerification =
  | { readonly ok: true; readonly indexPath: string; readonly rows: number; readonly documents: number }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] };

function refused(issues: readonly ValidationIssue[]): CatalogIndexVerification {
  return { ok: false, issues };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Package-relative POSIX path: the spelling index rows use, on every platform. */
function toPosix(value: string): string {
  return value.split(sep).join("/");
}

export function verifyCatalogIndex(input: CatalogIndexVerificationInput): CatalogIndexVerification {
  const indexPath = catalogIndexPathFor(input.packageRoot);
  let text: string;
  try {
    text = readFileSync(indexPath, "utf8");
  } catch (error) {
    return refused([
      validationIssue(
        "unreadable-source",
        "the catalog index cannot be read at " +
          indexPath +
          ": " +
          messageOf(error) +
          "; run `npm run catalog:index` to write it from the published bytes",
        "",
      ),
    ]);
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return refused([validationIssue("malformed-json", indexPath + " is not JSON: " + messageOf(error), "")]);
  }
  // The runtime's parser, not a second one: the gate cannot accept a document the
  // resolver would refuse (contract #45 section 3).
  const parsed = parseCatalogIndex(value, indexPath);
  if (!parsed.ok) return refused(parsed.issues);

  const issues: ValidationIssue[] = [];
  const catalogRoot = catalogRootFor(input.packageRoot);
  const documents = existsSync(catalogRoot) ? catalogDocuments(catalogRoot) : [];
  const registered = new Set<string>();

  parsed.index.scenarios.forEach((entry, index) => {
    const pointer = "/scenarios/" + index;
    registered.add(entry.path);
    let absolute: string;
    try {
      absolute = resolveEntryPath(input.packageRoot, entry.path);
    } catch (error) {
      issues.push(validationIssue("invalid-path", messageOf(error), pointer + "/path"));
      return;
    }
    if (!existsSync(absolute)) {
      issues.push(
        validationIssue(
          "unreadable-source",
          "the index registers " + entry.path + ' (case "' + entry.case + '"), but no such file is published at ' + absolute,
          pointer,
        ),
      );
      return;
    }
    // A3's compiler derives the identity a run would use and refuses a case the
    // document does not declare. A pack row is compiled *as that case*, which is the
    // only shape in which its reference is <family>/<carrier>--<case>.
    const compiled = compileScenarioCase(isPackPath(entry.path) ? { path: absolute, case: entry.case } : { path: absolute });
    if (compiled.status === "usage-error") {
      issues.push(
        validationIssue(
          "invalid-value",
          "the index selects case " +
            JSON.stringify(entry.case) +
            " of " +
            entry.path +
            ", but the document refuses that selection: " +
            compiled.usage.code +
            ": " +
            compiled.usage.message,
          pointer,
        ),
      );
      return;
    }
    if (compiled.status === "invalid") {
      issues.push(...compiled.issues.map((issue) => ({ ...issue, message: entry.path + ": " + issue.message })));
      return;
    }
    const verified = verifyCatalogSnapshot(entry, compiled.scenario.identity);
    if (!verified.ok) issues.push(...verified.issues);
  });

  for (const document of documents) {
    const relativePath = toPosix(relative(input.packageRoot, document));
    if (registered.has(relativePath)) continue;
    issues.push(
      validationIssue(
        "missing-required",
        relativePath +
          " is published under scenarios/catalog but the index carries no row for it; regenerate the index with `npm run catalog:index`",
        "/scenarios",
      ),
    );
  }

  if (issues.length > 0) return refused(issues);
  return { ok: true, indexPath, rows: parsed.index.scenarios.length, documents: documents.length };
}
