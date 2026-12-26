/**
 * The `validate` command (delivery contract #45 section 1; lane A4, ticket #53).
 *
 * Validation answers a different question than simulation, and this module keeps
 * them apart:
 *
 * - it reads the bytes once, runs the *same* strict pipeline A1/A3 use (byte
 *   snapshot, schema profile, pure semantics, predicate compilation) and then a
 *   **static** preflight - cwd resolution and target digest;
 * - it never executes the target, never launches anything, never writes a report
 *   and never produces a verdict;
 * - a green answer is {@link ValidationOutcome}, whose type has no `verdict`,
 *   `expectationMatched` or `artifacts` field at all, so "validate passed" cannot be
 *   quoted as "simulation PASS".
 *
 * Exit codes are the contract's: 0 valid, 2 refused (usage error or refused
 * scenario), 4 the validator itself failed. An internal fault returns exit 4 with
 * *no* issues, which is what keeps it from masquerading as a located refusal.
 */
import { PACKAGE_ROOT } from "../catalog/paths.ts";
import { verifyCatalogSnapshot } from "../catalog/verify.ts";
import { resolveTargetPath, readTarget } from "../preflight/target.ts";
import type { SimulationExitCode } from "../report/outcome.ts";
import {
  internalFaultOutcome,
  invalidOutcome,
  validOutcome,
  validateValidationOutcome,
  type ValidationOutcome,
} from "../report/v2/validation-outcome.ts";
import { compileScenarioCase } from "../scenario/compile/index.ts";
import { resolveScenarioCwd } from "../scenario/json/cwd.ts";
import { validationIssue, type ValidationIssue } from "../scenario/json/issues.ts";
import type { JsonScenarioTarget } from "../scenario/json/types.ts";
import { USAGE_TEXT, parseCliArgs } from "./args.ts";
import { resolveJsonRequest, usageIssue } from "./json-request.ts";
import { sourceKindOf, unsupportedFormatIssue } from "./source-kind.ts";

interface ValidateRequest {
  readonly scenarioPath?: string | undefined;
  readonly catalogId?: string | undefined;
  readonly caseName?: string | undefined;
  readonly cwd?: string | undefined;
  readonly packageRoot?: string | undefined;
}

interface ValidateIo {
  readonly write: (text: string) => void;
  readonly writeError: (text: string) => void;
}

const STDIO: ValidateIo = {
  write: (text) => {
    process.stdout.write(text);
  },
  writeError: (text) => {
    process.stderr.write(text);
  },
};

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The target digest is part of "could this be simulated", so it is checked statically. */
function targetIssues(scenarioPath: string, target: JsonScenarioTarget): readonly ValidationIssue[] {
  const path = resolveTargetPath(scenarioPath, target.path);
  let read;
  try {
    read = readTarget(path);
  } catch (error) {
    return [validationIssue("unreadable-source", `the scenario names the target ${target.path}, which cannot be read: ${messageOf(error)}`, "/target")];
  }
  if (read.sha256 !== target.sha256) {
    return [
      validationIssue(
        "invalid-value",
        `the scenario declares target.sha256 ${target.sha256}, but ${target.path} hashes to ${read.sha256}`,
        "/target/sha256",
      ),
    ];
  }
  return [];
}

/**
 * `compile` is the one injected collaborator: production passes A3's
 * `compileScenarioCase`, and a test can pass a compiler that throws to exercise the
 * exit-4 branch. Without a seam there, "an internal fault is exit 4 and not a
 * located refusal" would be unmeasurable.
 */
type ScenarioCompiler = typeof compileScenarioCase;

export function validateScenario(request: ValidateRequest, compile: ScenarioCompiler = compileScenarioCase): ValidationOutcome {
  try {
    // Format first: a retired suffix is not a document to read, so it must not reach
    // the resolver (which would report it as an unreadable path and hide the reason).
    if (request.scenarioPath !== undefined && sourceKindOf(request.scenarioPath) !== "json") {
      return invalidOutcome([unsupportedFormatIssue(request.scenarioPath)]);
    }
    const resolved = resolveJsonRequest({
      scenarioPath: request.scenarioPath,
      catalogId: request.catalogId,
      caseName: request.caseName,
      packageRoot: request.packageRoot ?? PACKAGE_ROOT,
    });
    if (!resolved.ok) return invalidOutcome("usage" in resolved ? [usageIssue(resolved.usage)] : resolved.issues);

    const compiled = compile({
      path: resolved.path,
      ...(resolved.caseName === null ? {} : { case: resolved.caseName }),
    });
    if (compiled.status === "usage-error") return invalidOutcome([usageIssue(compiled.usage)]);
    if (compiled.status === "invalid") return invalidOutcome(compiled.issues);

    const scenario = compiled.scenario;
    if (resolved.catalog !== null) {
      const verified = verifyCatalogSnapshot(resolved.catalog, scenario.identity);
      if (!verified.ok) return invalidOutcome(verified.issues);
    }

    const cwd = resolveScenarioCwd({ callerCwd: request.cwd, document: scenario.document });
    if (!cwd.ok) return invalidOutcome(cwd.issues);

    const target = targetIssues(resolved.path, scenario.document.target);
    if (target.length > 0) return invalidOutcome(target);

    const outcome = validOutcome(scenario.identity);
    const problems = validateValidationOutcome(outcome);
    if (problems.length > 0) return internalFaultOutcome(`the validator produced an inconsistent outcome: ${problems.join("; ")}`);
    return outcome;
  } catch (error) {
    return internalFaultOutcome(messageOf(error));
  }
}

/** Human rendering; every value is already in the structured outcome. */
function renderValidationOutcome(outcome: ValidationOutcome): string {
  const lines = [`status: ${outcome.status} (exit ${outcome.exitCode})`];
  if (outcome.scenarioIdentity !== null) {
    const identity = outcome.scenarioIdentity;
    lines.push(`scenario: ${identity.reference} (sourceKind ${identity.sourceKind}, sha256 ${identity.sha256})`);
    lines.push(`path: ${identity.path}`);
  }
  for (const issue of outcome.issues) {
    const where = issue.line === undefined ? issue.pointer : `${issue.pointer} at ${issue.line}:${issue.column ?? 0}`;
    lines.push(`- ${issue.code} ${where}: ${issue.message}`);
  }
  lines.push(outcome.message);
  lines.push("note: validating only proves the scenario could be simulated; it is not a PASS");
  return `${lines.join("\n")}\n`;
}

interface ValidateCliResult {
  readonly exitCode: SimulationExitCode;
  /** Null only for `--help`, which is not an outcome. */
  readonly outcome: ValidationOutcome | null;
}

/**
 * The injectable/observable seams of one `validate` call (pi-workflow-simulator#95).
 *
 * `io` is the text channel and `onResult` is the structured result; the bin passes
 * nothing. Module-local on purpose - a seam on the entry, not a second export surface.
 */
interface ValidateSeams {
  readonly io?: ValidateIo;
  /** The package root a `--catalog-id` resolves against. */
  readonly packageRoot?: string;
  readonly onResult?: (result: ValidateCliResult) => void;
}

interface ValidateCliInput extends ValidateSeams {
  readonly argv: readonly string[];
}

async function runValidateCli(input: ValidateCliInput): Promise<ValidateCliResult> {
  const io = input.io ?? STDIO;
  const parsed = parseCliArgs(input.argv);
  if (parsed.kind === "help") {
    io.write(`${USAGE_TEXT}\n`);
    return { exitCode: 0, outcome: null };
  }
  if (parsed.kind === "usage-error") {
    io.writeError(`${parsed.message}\n\n${USAGE_TEXT}\n`);
    return { exitCode: 2, outcome: null };
  }
  if (parsed.kind !== "validate") {
    io.writeError(`the ${parsed.kind} command does not validate; use \`validate <scenario>\`\n`);
    return { exitCode: 2, outcome: null };
  }
  const outcome = validateScenario({
    ...(parsed.scenarioPath === null ? {} : { scenarioPath: parsed.scenarioPath }),
    ...(parsed.catalogId === null ? {} : { catalogId: parsed.catalogId }),
    ...(parsed.caseName === null ? {} : { caseName: parsed.caseName }),
    ...(parsed.cwd === null ? {} : { cwd: parsed.cwd }),
    ...(input.packageRoot === undefined ? {} : { packageRoot: input.packageRoot }),
  });
  if (parsed.json) io.write(`${JSON.stringify(outcome, null, 2)}\n`);
  else if (outcome.status === "valid") io.write(renderValidationOutcome(outcome));
  else io.writeError(renderValidationOutcome(outcome));
  return { exitCode: outcome.exitCode, outcome };
}

/** Bin entry for the subcommand; the exit code is the only signal a shell needs. */
export async function validateMain(argv: readonly string[], seams: ValidateSeams = {}): Promise<SimulationExitCode> {
  const { onResult, ...input } = seams;
  const result = await runValidateCli({ ...input, argv });
  onResult?.(result);
  return result.exitCode;
}
