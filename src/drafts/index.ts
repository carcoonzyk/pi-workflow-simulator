/**
 * Public surface of the draft-writer lane (pi-workflow-simulator#60).
 *
 * Kernel-free and inert on import: this is the author-side helper that owns the
 * draft directory layout, the atomic replace, the content-sha revision archive, the
 * escape refusals, and the `DraftIo` seam the write path publishes through (ticket
 * #72). The simulator never imports it (test/drafts/wiring-boundary.test.ts measures
 * that over the whole authored tree), and it never judges a document - that is
 * `validate`'s job.
 */
export * from "./types.ts";
export {
  classifyDraftSegment,
  containedPath,
  draftRevisionPath,
  ensureDraftDirectories,
  resolveDraftLocation,
  resolveDraftsRoot,
  stagingPathFor,
} from "./layout.ts";
export { writeDraftScenario } from "./write.ts";
export { NODE_FS_IO } from "./io.ts";
export type { DraftIo } from "./io.ts";
export { readDraftRevision, readDraftScenario } from "./read.ts";
export { sha256OfBytes } from "./digest.ts";
