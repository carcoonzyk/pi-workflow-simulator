/**
 * Public surface of the promotion lane (pi-workflow-simulator#61).
 *
 * Kernel-free and inert on import: the gates read files and compare digests, the
 * transaction moves bytes, and the simulator is reached only through the injected
 * `TeethRunner`. The delivery surface (CLI / Codemode) supplies that runner and the
 * review source; nothing here starts a run implicitly.
 *
 * A note on what is *not* here: the OneDev client and the "run one scenario" adapter
 * are kernel-bound/instance-bound, so they live with the delivery surface. This
 * module owns the rules, not the wiring, which is also why its whole surface is
 * compiled under `tsconfig.strict.json`.
 */
export type {
  CandidateDocument,
  DocumentTeeth,
  LifecycleRefusal,
  LifecycleRefusalCode,
  LifecycleResult,
  PromotionFaults,
  PromotionReceipt,
  PromotionRequest,
  PromotionResult,
  ReviewBinding,
  ReviewComment,
  ReviewSource,
  ReviewThreadResult,
  ScenarioLocator,
  TeethRerun,
  TeethRunResult,
  TeethRunner,
  TeethTarget,
} from "./types.ts";
export { LIFECYCLE_REFUSAL_CODES } from "./types.ts";
export { refusal } from "./refusal.ts";
export { loadCandidateDocument } from "./candidate.ts";
export { assessReview, parseReviewComment, type ReviewGateRequest } from "./review.ts";
export { checkTeeth, type TeethGateRequest } from "./teeth.ts";
export { createLocator, scanCandidates, scanCatalog, type LocatorInput, type ScenarioDirectoryEntry } from "./locator.ts";
export { CATALOG_INDEX_FILE, commitTransaction, stageCatalog, type CommitInput, type StageInput, type StagedCatalog } from "./transaction.ts";
export { snapshotCatalog, sameSnapshot, type CatalogSnapshot } from "./staging.ts";
export { promoteCandidate } from "./promote.ts";
