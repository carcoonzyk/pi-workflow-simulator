import { isAbsolute } from "node:path";
import { isRecord } from "../../contracts/primitives.ts";
import { validationIssue, type ValidationIssue } from "./issues.ts";

/**
 * Actual cwd resolution (contract #38 section 4).
 *
 * Precedence is caller, then `scenario.context.cwd`, then a named refusal. The
 * shell cwd is never a fallback: it would make the same scenario mean different
 * things depending on who invoked the simulator, and a report could not say
 * which directory the evidence describes.
 */
export interface ScenarioCwdInput {
  /** Explicit caller cwd (CLI `--cwd` / Codemode option); highest precedence. */
  readonly callerCwd?: string | undefined;
  /** The loaded document; only `context.cwd` is read from it. */
  readonly document: unknown;
}

export type ScenarioCwdResolution =
  | { readonly ok: true; readonly cwd: string; readonly source: "caller" | "scenario" }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] };

function contextCwd(document: unknown): unknown {
  if (!isRecord(document)) return undefined;
  const context = document["context"];
  return isRecord(context) ? context["cwd"] : undefined;
}

export function resolveScenarioCwd(input: ScenarioCwdInput): ScenarioCwdResolution {
  if (input.callerCwd !== undefined) {
    if (!isAbsolute(input.callerCwd)) {
      return {
        ok: false,
        issues: [validationIssue("cwd-not-absolute", `caller cwd must be an absolute path, got ${JSON.stringify(input.callerCwd)}`, "")],
      };
    }
    return { ok: true, cwd: input.callerCwd, source: "caller" };
  }

  const fromScenario = contextCwd(input.document);
  if (typeof fromScenario === "string") {
    if (!isAbsolute(fromScenario)) {
      return {
        ok: false,
        issues: [validationIssue("cwd-not-absolute", `scenario.context.cwd must be an absolute path, got ${JSON.stringify(fromScenario)}`, "/context/cwd")],
      };
    }
    return { ok: true, cwd: fromScenario, source: "scenario" };
  }

  return {
    ok: false,
    issues: [
      validationIssue(
        "cwd-unresolvable",
        "no absolute cwd: pass one explicitly or set scenario.context.cwd; the simulator never falls back to the shell cwd",
        "",
      ),
    ],
  };
}
