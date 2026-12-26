/**
 * Package entry: expose the real simulator extension and its existing contracts.
 * No example tools, dispatch, state, or runtime side effects live here.
 */
import piWorkflowSimulatorExtension from "./extension/index.ts";

/**
 * The extension registration this package publishes.
 *
 * The import binding (rather than a bare `export { default } from`) is what makes the
 * dependency real: the package entry *consumes* the extension's default export, so the
 * entry point and the extension cannot drift apart without a compile error
 * (pi-workflow-simulator#95, S4d extension wave).
 */
export default piWorkflowSimulatorExtension;
export * from "./contracts/index.ts";
