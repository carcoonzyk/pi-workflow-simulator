/**
 * Preflight orchestration (lane A3, pi-workflow-simulator#14).
 *
 * A preflight answers exactly one question: may this scenario be simulated at all?
 * It assembles the run identity (explicit cwd, scenario/target digests, agent
 * digest, spawn budget, pinned compatibility source) plus the vendored static
 * validation evidence in a single pass. A failed preflight never reaches the
 * kernel and never produces a verdict: design #7 section 2 makes that a CLI exit
 * code 2, not a Simulation Verdict.
 *
 * Two behaviours are worth naming because they are easy to get subtly wrong:
 *
 * - **`cwd` is required and explicit.** The shell's current directory is never a
 *   fallback (design #7 section 2): an implicit cwd would make agent discovery and
 *   therefore `agentsDigest` unreproducible, and a report could not be replayed.
 * - **The reported `compatibilitySource` is always the pinned baseline.** A
 *   caller's claim is compared, never copied: if the claim differs, the run fails
 *   with the `source` kind and the report still names the bytes that exist.
 *
 * A module that binds the vendored validator necessarily pulls the verbatim kernel
 * into the TypeScript program, so this file and `static-validation.ts` are the two
 * authored modules excluded from the strict (`exactOptionalPropertyTypes`) program
 * - `test/guards/tsconfig-strictness.test.ts` pins that exclusion file by file.
 */
import { statSync } from "node:fs";
import { resolve } from "node:path";
import type {
  CompatibilitySource,
  PreflightAgent,
  PreflightError,
  PreflightResult,
  PreflightValidation,
  PreflightTarget,
  SpawnBudget,
} from "../contracts/preflight.ts";
import { AGENT_SCOPE } from "../contracts/preflight.ts";
import { isNonEmptyString } from "../contracts/primitives.ts";
import { SCENARIO_CONTRACT_VERSION, type ScenarioDefinition } from "../contracts/scenario.ts";
import { agentsDigest, discoverAgentCatalog, type AgentCatalog } from "../agents/index.ts";
import { normalizeWorkflowArgs } from "../vendor/pi-subagents/index.ts";
import { COMPATIBILITY_SOURCE, lockCompatibilitySource } from "./compatibility.ts";
import { readTarget, resolveTargetPath } from "./target.ts";
import { validateForPreflight } from "./static-validation.ts";

export interface BuildPreflightInput {
  /** Path to the scenario module; relative paths resolve against `cwd`. */
  readonly scenarioPath: string;
  /** Explicit run cwd. Omitting it is a named `cwd` failure, never a shell fallback. */
  readonly cwd?: string;
  /**
   * The scenario definition to preflight.
   *
   * It is a typed value, not a module namespace: since the hard cutover
   * (pi-workflow-simulator#68) the only runtime producer is the JSON compiler
   * (`compileCaseDocument`), which cannot emit a value outside `ScenarioDefinition`.
   * The retired `defineScenario` shape checker went with the module loader it served;
   * what replaces it is the type (compile time) plus the A1 schema (the only runtime
   * input), and `test/guards/no-legacy-scenario-path.test.ts` pins that there is no
   * second producer.
   */
  readonly definition: ScenarioDefinition;
  /** Agent-discovery environment; defaults to `process.env`. Tests pass an empty object. */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** Home directory for user agent definitions; defaults to `os.homedir()`. */
  readonly homeDir?: string;
  /** Caller's compatibility claim; only a value equal to the vendored baseline is accepted. */
  readonly compatibilitySource?: CompatibilitySource;
}

/** A preflight that refused: the only legal next step is to stop. */
export class PreflightRefusedError extends Error {
  readonly errors: PreflightResult["errors"];

  constructor(errors: PreflightResult["errors"]) {
    super(`preflight refused to start: ${errors.map((error) => `${error.kind}: ${error.message}`).join("; ")}`);
    this.name = "PreflightRefusedError";
    this.errors = errors;
  }
}

/** The single gate between preflight and the kernel: a failed preflight cannot pass it. */
export function assertPreflightOk(result: PreflightResult): PreflightResult {
  if (result.status === "ok") return result;
  throw new PreflightRefusedError(result.errors);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function checkCwd(cwd: unknown): PreflightError | undefined {
  if (typeof cwd !== "string" || cwd.trim() === "") {
    return { kind: "cwd", message: "preflight requires an explicit cwd; the shell's current directory is never used as a fallback" };
  }
  if (!cwd.startsWith("/")) {
    return { kind: "cwd", message: `cwd must be an absolute path, got "${cwd}"` };
  }
  let stats;
  try {
    stats = statSync(cwd);
  } catch {
    return { kind: "cwd", message: `cwd does not name an existing directory: "${cwd}"` };
  }
  if (!stats.isDirectory()) return { kind: "cwd", message: `cwd is not a directory: "${cwd}"` };
  return undefined;
}

interface Stage<T> {
  readonly value?: T;
  readonly script?: string;
  readonly error?: PreflightError;
}

function loadTarget(scenarioPath: string, definition: ScenarioDefinition): Stage<PreflightTarget> {
  const targetPath = resolveTargetPath(scenarioPath, definition.target.path);
  try {
    const read = readTarget(targetPath);
    if (read.sha256 !== definition.target.sha256) {
      return {
        value: { path: targetPath, sha256: read.sha256 },
        error: {
          kind: "target",
          message: `target digest mismatch at ${targetPath}: the scenario recorded ${definition.target.sha256}, the file has ${read.sha256}`,
        },
      };
    }
    return { value: { path: targetPath, sha256: read.sha256 }, script: read.script };
  } catch (error) {
    return {
      value: { path: targetPath, sha256: definition.target.sha256 },
      error: { kind: "target", message: messageOf(error) },
    };
  }
}

function loadArgs(raw: unknown): Stage<Readonly<Record<string, unknown>>> {
  const normalized = normalizeWorkflowArgs(raw);
  if ("error" in normalized) return { error: { kind: "args", message: normalized.error } };
  return { value: normalized.args };
}

function loadAgents(cwd: string, input: BuildPreflightInput): Stage<AgentCatalog> {
  let catalog: AgentCatalog;
  try {
    catalog = discoverAgentCatalog({
      cwd,
      ...(input.env === undefined ? {} : { env: input.env }),
      ...(input.homeDir === undefined ? {} : { homeDir: input.homeDir }),
    });
  } catch (error) {
    return { error: { kind: "agent", message: `agent catalog discovery failed for ${cwd}: ${messageOf(error)}` } };
  }
  if (catalog.diagnostics.length > 0) {
    const lines = catalog.diagnostics.map((diagnostic) => `- ${diagnostic.path}: ${diagnostic.error}`);
    return {
      value: catalog,
      error: { kind: "agent", message: `agent catalog is not usable for ${cwd}:\n${lines.join("\n")}` },
    };
  }
  if (catalog.agents.length === 0) {
    return {
      value: catalog,
      error: {
        kind: "agent",
        message: `agent catalog resolved no launchable agents for ${cwd}; a workflow that names a child agent cannot be validated against an empty catalog`,
      },
    };
  }
  return { value: catalog };
}

function loadSource(claim: CompatibilitySource | undefined): Stage<CompatibilitySource> {
  const lock = lockCompatibilitySource({ candidate: claim ?? COMPATIBILITY_SOURCE });
  if (lock.ok) return { value: COMPATIBILITY_SOURCE };
  return { error: { kind: "source", message: lock.problems.join("; ") } };
}

/** A failed preflight still reports validation evidence; it just could not run it. */
function validationNotReached(errors: readonly PreflightError[]): PreflightValidation {
  const reasons = errors.map((error) => `${error.kind}: ${error.message}`).join("; ");
  return { ok: false, errors: [{ message: `static validation was not reached: ${reasons === "" ? "preflight refused" : reasons}` }], warnings: [] };
}

interface Assembly {
  readonly cwd: string;
  readonly scenarioPath: string;
  readonly target: PreflightTarget;
  readonly args: Readonly<Record<string, unknown>>;
  readonly agents: readonly PreflightAgent[];
  readonly digest: string;
  readonly spawnBudget: SpawnBudget;
  readonly validation: PreflightValidation;
  readonly errors: readonly PreflightError[];
}

function assemble(assembly: Assembly): PreflightResult {
  return {
    status: assembly.errors.length === 0 ? "ok" : "failed",
    cwd: assembly.cwd,
    agentScope: AGENT_SCOPE,
    agentsDigest: assembly.digest,
    agents: assembly.agents,
    spawnBudget: assembly.spawnBudget,
    validation: assembly.validation,
    args: assembly.args,
    target: assembly.target,
    scenario: { path: assembly.scenarioPath, contractVersion: SCENARIO_CONTRACT_VERSION },
    compatibilitySource: COMPATIBILITY_SOURCE,
    errors: assembly.errors,
  };
}

/** The no-evidence shape: every field present, no digest invented, status failed. */
function refuse(cwd: string, scenarioPath: string, errors: readonly PreflightError[]): PreflightResult {
  return assemble({
    cwd,
    scenarioPath,
    // No target identity was established, so no digest is claimed ("" not a fake hex).
    target: { path: "", sha256: "" },
    args: {},
    agents: [],
    // The digest of an empty definition set, derived from the same function: a
    // failed preflight never reaches a report, so this is a shape, not evidence.
    digest: agentsDigest([]),
    spawnBudget: { limit: 0, required: 0 },
    validation: validationNotReached(errors),
    errors,
  });
}

export function buildPreflight(input: BuildPreflightInput): PreflightResult {
  const cwdError = checkCwd(input.cwd);
  if (cwdError !== undefined) return refuse(typeof input.cwd === "string" ? input.cwd : "", "", [cwdError]);
  const cwd = input.cwd as string;

  if (!isNonEmptyString(input.scenarioPath)) {
    return refuse(cwd, "", [{ kind: "scenario", message: "scenarioPath must be a non-empty path" }]);
  }
  const scenarioPath = resolve(cwd, input.scenarioPath);

  // Presence only: a caller that reached here without a definition has a programming
  // error, and it must be a named refusal rather than a TypeError from inside the
  // target reader. Shape is not re-validated - the type and the A1 schema own that.
  if (input.definition === undefined || input.definition === null) {
    return refuse(cwd, scenarioPath, [
      { kind: "scenario", message: "no scenario definition was supplied: the preflight cannot assemble an identity for a run that has nothing to simulate" },
    ]);
  }
  const definition = input.definition;

  const targetStage = loadTarget(scenarioPath, definition);
  const argsStage = loadArgs(definition.args);
  const agentsStage = loadAgents(cwd, input);
  const sourceStage = loadSource(input.compatibilitySource);

  const errors: PreflightError[] = [targetStage.error, argsStage.error, agentsStage.error, sourceStage.error]
    .filter((error): error is PreflightError => error !== undefined);

  const catalog = agentsStage.value;
  let validation = validationNotReached(errors);
  let spawnBudget: SpawnBudget = { limit: catalog?.maxSubagentSpawnsPerRun ?? 0, required: 0 };
  const script = targetStage.script;
  if (script !== undefined && catalog !== undefined && agentsStage.error === undefined) {
    try {
      const outcome = validateForPreflight(catalog, script);
      validation = outcome.validation;
      spawnBudget = outcome.spawnBudget;
      errors.push(...outcome.errors);
    } catch (error) {
      errors.push({ kind: "validation", message: `static validation could not be completed: ${messageOf(error)}` });
    }
  }

  return assemble({
    cwd,
    scenarioPath,
    target: targetStage.value ?? { path: "", sha256: "" },
    args: argsStage.value ?? {},
    agents: (catalog?.agents ?? []).map((agent) => ({ name: agent.name, source: agent.source, path: agent.path })),
    digest: catalog?.digest ?? agentsDigest([]),
    spawnBudget,
    validation,
    errors,
  });
}
