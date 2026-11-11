/**
 * The runtime cross-check of a catalog entry against the bytes that were read
 * (delivery contract #45 section 3: "运行必须再校验实际文档 meta.reference 与
 * index.reference 一致、sourceKind=catalog、实际字节 sha 与 index 一致").
 *
 * This is the *only* place that decides the index told the truth, and it runs on the
 * identity A1 produced from the single byte snapshot - never on the index. A stale
 * entry (file edited after the index was built) therefore refuses the run instead of
 * simulating content the index no longer describes.
 *
 * A pack is indexed under `<family>/<carrier>`; the case the caller selected turns
 * that into `<family>/<carrier>--<case>`. The suffix is matched exactly, so an entry
 * for one pack can never accept another pack's case.
 */
import { validationIssue, type ValidationIssue } from "../scenario/json/issues.ts";
import type { JsonScenarioIdentityV2 } from "../scenario/json/types.ts";
import type { CatalogIndexEntry, CatalogSnapshotVerification } from "./types.ts";

const POINTER = "/scenarios";

function refuse(issues: readonly ValidationIssue[]): CatalogSnapshotVerification {
  return { ok: false, issues };
}

/** The reference the entry promises for the case the caller selected. */
export function expectedReference(entry: CatalogIndexEntry, caseName: string | null): string {
  return caseName === null ? entry.reference : `${entry.reference}--${caseName}`;
}

export function verifyCatalogSnapshot(entry: CatalogIndexEntry, identity: JsonScenarioIdentityV2, caseName: string | null): CatalogSnapshotVerification {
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
  const expected = expectedReference(entry, caseName);
  if (identity.reference !== expected) {
    issues.push(
      validationIssue(
        "invalid-value",
        `the document's meta derives the reference "${identity.reference}", but the index entry "${entry.reference}" promises "${expected}"`,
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
