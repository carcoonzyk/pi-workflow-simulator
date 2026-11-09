/**
 * Public surface of the preflight lane (A3, pi-workflow-simulator#14).
 *
 * B (scenario runner) and the future CLI/tool import from here and nowhere
 * else, so the preflight implementation stays swappable and the "a failed
 * preflight never starts a simulation" gate has exactly one entry point.
 */
export {
  assertPreflightOk,
  buildPreflight,
  PreflightRefusedError,
  type BuildPreflightInput,
} from "./build-preflight.ts";
export { COMPATIBILITY_SOURCE, lockCompatibilitySource, type CompatibilityLock, type CompatibilityLockOptions } from "./compatibility.ts";
export { defineScenario, readScenarioDefinition, ScenarioModuleError } from "./scenario-module.ts";
