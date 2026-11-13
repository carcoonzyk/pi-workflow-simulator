/**
 * Public surface of the catalog lane (pi-workflow-simulator#53, #59).
 *
 * Kernel-free: the index is data, the resolution is a filesystem read, and the
 * cross-check compares two already-computed identities.
 */
export type {
  CatalogIndex,
  CatalogIndexEntry,
  CatalogResolved,
} from "./types.ts";
export { CATALOG_INDEX_FILE, CATALOG_SUBDIR } from "./types.ts";
export { PACKAGE_ROOT, catalogIndexPathFor, catalogRootFor } from "./paths.ts";
export { parseCatalogIndex } from "./document.ts";
export { renderCatalogIndex, type CatalogBuildInput, type CatalogBuildResult } from "./build.ts";
export { catalogDocuments } from "./documents.ts";
export { verifyCatalogIndex, type CatalogIndexVerification, type CatalogIndexVerificationInput } from "./integrity.ts";
export { writeCatalogIndex, type CatalogIndexWriteInput, type CatalogIndexWriteResult } from "./write.ts";
export {
  CATALOG_INDEX_USAGE,
  catalogIndexScript,
  runCatalogIndexCommand,
  type CatalogIndexCommandOptions,
  type CatalogIndexCommandResult,
} from "./command.ts";
export { resolveCatalogReference, type ResolveCatalogInput } from "./resolve.ts";
