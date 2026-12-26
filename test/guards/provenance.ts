import { auditVendorManifest, listVendoredFiles, loadVendorManifest } from "../../src/vendor/manifest.ts";

/**
 * The single entry point of the repository provenance gate.
 *
 * Both the production assertion (repository root) and its bite-proof (a tampered
 * fixture root) call this function, so a gate whose digest comparison silently
 * stopped running would also stop failing its own proof. The reconciliation
 * covers both directions plus the recorded digests: a path-only census would let
 * "copied bytes, stale digest" drift through every gate.
 */
export function provenanceProblems(root: string): string[] {
  return auditVendorManifest(loadVendorManifest(root), listVendoredFiles(root));
}
