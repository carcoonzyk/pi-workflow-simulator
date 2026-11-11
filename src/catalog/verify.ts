/**
 * The runtime cross-check of a catalog entry against the bytes that were read
 * (contract #45 section 3: "运行必须再校验实际文档 meta.reference 与 index.reference
 * 一致、sourceKind=catalog、实际字节 sha 与 index 一致"; contract #43 section 2 pins the
 * case reference to `<family>/<carrier>--<case>`).
 *
 * This is the *only* place that decides the index told the truth, and it runs on the
 * identity A1 produced from the single byte snapshot - never on the index. A stale
 * entry (file edited after the index was built) therefore refuses the run instead of
 * simulating content the index no longer describes.
 *
 * The expected reference is derived from the entry's **own** case, so an entry for
 * one Carrier Case can never accept another case's run. The `--` spelling comes from
 * A3's `packCaseReference`; this module owns no second grammar for it.
 */
import { packCaseReference, parseCaseReference } from "../scenario/compile/reference.ts";
import { validationIssue, type ValidationIssue } from "../scenario/json/issues.ts";
import type { JsonScenarioIdentityV2 } from "../scenario/json/types.ts";
import { isPackPath, type CatalogIndexEntry, type CatalogSnapshotVerification } from "./types.ts";

const POINTER = "/scenarios";

function refuse(issues: readonly ValidationIssue[]): CatalogSnapshotVerification {
  return { ok: false, issues };
}

/** The reference the entry promises: `<family>/<name>` for a single, `<family>/<carrier>--<case>` for a pack. */
export function expectedReference(entry: Pick<CatalogIndexEntry, "reference" | "path" | "case">): string {
  if (!isPackPath(entry.path)) return entry.reference;
  const parsed = parseCaseReference(entry.reference);
  return parsed.ok ? packCaseReference(parsed.reference.family, parsed.reference.carrier, entry.case) : `${entry.reference}--${entry.case}`;
}

export function verifyCatalogSnapshot(entry: CatalogIndexEntry, identity: JsonScenarioIdentityV2): CatalogSnapshotVerification {
  const issues: ValidationIssue[] = [];
  if (identity.sourceKind !== "catalog") {
    issues.push(
      validationIssue(
        "invalid-value",
        `the resolved file is registered as catalog evidence, but its profile is ${identity.sourceKind}; a draft can never satisfy a catalogId`,
        POINTER,
      ),
    );
  }
  const expected = expectedReference(entry);
  if (identity.reference !== expected) {
    issues.push(
      validationIssue(
        "invalid-value",
        `the document's meta derives the reference "${identity.reference}", but the index entry ${entry.path} (case "${entry.case}") promises "${expected}"`,
        POINTER,
      ),
    );
  }
  if (identity.sha256 !== entry.sha256) {
    issues.push(
      validationIssue(
        "invalid-value",
        `the catalog index registered sha256 ${entry.sha256}, but the bytes at the resolved path hash to ${identity.sha256}; the index is stale`,
        POINTER,
      ),
    );
  }
  return issues.length === 0 ? { ok: true } : refuse(issues);
}
