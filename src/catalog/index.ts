/**
 * Public surface of the catalog lane (pi-workflow-simulator#53, #59).
 *
 * Kernel-free: the index is data, the resolution is a filesystem read, and the
 * cross-check compares two already-computed identities.
 */
export type {
  CatalogIndex,
  CatalogIndexEntry,
} from "./types.ts";
export { CATALOG_INDEX_FILE, CATALOG_SUBDIR } from "./types.ts";
export { PACKAGE_ROOT, catalogIndexPathFor, catalogRootFor } from "./paths.ts";
export { parseCatalogIndex } from "./document.ts";
export { renderCatalogIndex } from "./build.ts";
export { catalogDocuments } from "./documents.ts";
export { verifyCatalogIndex, type CatalogIndexVerification } from "./integrity.ts";
export { writeCatalogIndex, type CatalogIndexWriteResult } from "./write.ts";
export {
  CATALOG_INDEX_USAGE,
  catalogIndexScript,
  runCatalogIndexCommand,
} from "./command.ts";
export { resolveCatalogReference } from "./resolve.ts";
