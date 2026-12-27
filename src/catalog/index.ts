/**
 * Runtime surface of the catalog lane (pi-workflow-simulator#53, #59).
 *
 * Kernel-free: the index is data, the resolution is a filesystem read, and the
 * cross-check compares two already-computed identities.
 *
 * #95 S4b/S4d: this module is the `catalog:index` / `catalog:check` runtime entry
 * (knip.json's `src/catalog/index.ts!`), so it publishes exactly what those two
 * commands reach — `catalogIndexScript`. The usage text and the command helper that
 * the entry wraps are internal to `command.ts`: the tests reach them through this
 * same published function in a real child process (exit code, stdout, stderr), which
 * is the contract a shell sees, so a second published address would only be a second
 * way to say the same thing.
 */
export { catalogIndexScript } from "./command.ts";
