/**
 * Scenario module loading (lane B2, pi-workflow-simulator#20 item 2).
 *
 * This is the **only** file in the repository allowed to import a module whose
 * specifier is decided at runtime, and the allowance is keyed on this file, this
 * function and this parameter (see `SCENARIO_LOADER_SITES` in
 * `test/guards/dispatch-scanner.ts`): the no-real-dispatch guard treats every
 * unauditable specifier as a finding, and the CLI has exactly one legitimate
 * reason to build one - the user named a scenario file on the command line.
 *
 * What makes that safe is that the specifier is *not* free-form:
 *
 * - it must be an absolute path (a bare package name, a relative path or a URL is
 *   refused, so `simulate_workflow({ scenario: "pi-subagents" })` cannot load a
 *   dependency);
 * - it must resolve to an existing regular file with a module extension this
 *   project runs (`.ts`, `.js`, `.mjs`);
 * - every refusal is a named `scenario` preflight error, i.e. exit code 2 with no
 *   simulation started and no verdict, rather than a crash or a silent success.
 *
 * The runner and the preflight both take an already-imported namespace on purpose
 * (see `src/scenario/runner.ts`); this module is the seam that produces it, and
 * the only place that knows about the filesystem decision.
 */
import { statSync } from "node:fs";
import { extname, isAbsolute } from "node:path";
import { isNonEmptyString, isRecord } from "../contracts/primitives.ts";
import type { PreflightError } from "../contracts/preflight.ts";

/** Module extensions the simulator is willing to load as a scenario. */
export const SCENARIO_MODULE_EXTENSIONS = [".ts", ".js", ".mjs"] as const;

export type ScenarioModuleLoad =
  | { readonly ok: true; readonly namespace: unknown }
  | { readonly ok: false; readonly error: PreflightError };

/** A scenario's own run context (`context.cwd`), or a named refusal when it is malformed. */
export type ScenarioContextRead =
  | { readonly ok: true; readonly cwd: string | null }
  | { readonly ok: false; readonly error: PreflightError };

function refuse(message: string): ScenarioModuleLoad {
  return { ok: false, error: { kind: "scenario", message } };
}

/** Path-shape gate: absolute, module extension, existing regular file. */
function checkScenarioPath(path: string): PreflightError | undefined {
  if (!isNonEmptyString(path)) return { kind: "scenario", message: "scenario path must be a non-empty absolute path" };
  if (!isAbsolute(path)) {
    return {
      kind: "scenario",
      message: `scenario path must be absolute, got "${path}"; a relative path or a package name is never resolved against the shell directory`,
    };
  }
  if (!(SCENARIO_MODULE_EXTENSIONS as readonly string[]).includes(extname(path))) {
    return {
      kind: "scenario",
      message: `scenario module must end in ${SCENARIO_MODULE_EXTENSIONS.join(", ")}, got "${path}"`,
    };
  }
  let stats;
  try {
    stats = statSync(path);
  } catch {
    return { kind: "scenario", message: `scenario module does not exist: "${path}"` };
  }
  if (!stats.isFile()) return { kind: "scenario", message: `scenario path is not a regular file: "${path}"` };
  return undefined;
}

/**
 * Imports one scenario module from an absolute path.
 *
 * The `import(path)` below is the declared loader site. It must stay the *only*
 * dynamic import in the authored tree, and its specifier must stay the `path`
 * parameter of this function: a computed expression here would be an unauditable
 * dispatch and the guard is right to call it one.
 */
export async function loadScenarioModule(path: string): Promise<ScenarioModuleLoad> {
  const problem = checkScenarioPath(path);
  if (problem !== undefined) return { ok: false, error: problem };
  try {
    const namespace: unknown = await import(path);
    return { ok: true, namespace };
  } catch (error) {
    return refuse(`scenario module could not be loaded from "${path}": ${error instanceof Error ? error.message : String(error)}`);
  }
}

/**
 * Reads `context.cwd` from a scenario module.
 *
 * A0's `ScenarioDefinition` (frozen) has no `context`; the B0 plan puts the run
 * context there. Reading it here - instead of teaching the contract a new field -
 * keeps the loader forward compatible without letting a *malformed* context be
 * silently ignored: a `context` that is not an object, or a `cwd` that is not an
 * absolute path, is a named refusal. An absent context is simply "not declared",
 * and the preflight then refuses for the missing cwd.
 */
export function readScenarioContext(namespace: unknown): ScenarioContextRead {
  if (!isRecord(namespace)) return { ok: true, cwd: null };
  const definition = namespace["default"];
  if (!isRecord(definition)) return { ok: true, cwd: null };
  const context = definition["context"];
  if (context === undefined) return { ok: true, cwd: null };
  if (!isRecord(context)) return { ok: false, error: { kind: "scenario", message: "scenario.context must be an object when present" } };
  const cwd = context["cwd"];
  if (cwd === undefined) return { ok: true, cwd: null };
  if (!isNonEmptyString(cwd) || !isAbsolute(cwd)) {
    return { ok: false, error: { kind: "scenario", message: `scenario.context.cwd must be an absolute path, got ${JSON.stringify(cwd)}` } };
  }
  return { ok: true, cwd };
}
