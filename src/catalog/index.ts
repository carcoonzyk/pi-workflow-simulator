/**
 * Runtime surface of the catalog lane (pi-workflow-simulator#53, #59).
 *
 * Kernel-free: the index is data, the resolution is a filesystem read, and the
 * cross-check compares two already-computed identities.
 *
 * #95 S4b: this module is the `catalog:index` / `catalog:check` runtime entry
 * (knip.json's `src/catalog/index.ts!`), so it publishes exactly what those two
 * commands reach — `catalogIndexScript` and the usage/subcommand surface it wraps.
 * The bulk re-export block that followed was read only by the test suite; those
 * consumers now import the module that declares what they use, which is the same
 * fact with one owner instead of two addresses.
 */
export {
  CATALOG_INDEX_USAGE,
  catalogIndexScript,
  runCatalogIndexCommand,
} from "./command.ts";
