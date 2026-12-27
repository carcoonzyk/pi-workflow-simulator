/**
 * Public contract surface of pi-workflow-simulator.
 *
 * Downstream lanes (A1 kernel, A2 agent resolution, B scenarios/reports) import
 * from here so there is exactly one definition of every verdict, projection and
 * validator. Nothing in this directory performs IO or launches a child.
 */
export * from "./launch.ts";
export * from "./preflight.ts";
export * from "./primitives.ts";
export * from "./report.ts";
export * from "./scenario.ts";
export * from "./validation-result.ts";
export * from "./verdict.ts";
