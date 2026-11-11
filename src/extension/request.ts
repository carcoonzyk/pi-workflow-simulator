/**
 * The Codemode selector (lane A4, ticket #53; delivery contract #45 sections 1-2).
 *
 * Both tools (`simulate_workflow` and `validate_workflow_scenario`) accept the same
 * two ways to name a file, and exactly one of them:
 *
 * - `scenario`: an absolute path to a `.scenario.json`/`.pack.json` (or, for
 *   `simulate_workflow` only, a legacy `.ts`/`.js`/`.mjs` module);
 * - `catalogId`: `<family>/<name>` resolved through the published catalog index.
 *
 * The exclusivity is enforced here rather than in a JSON Schema `oneOf`, because the
 * host's parameter validation reports a schema mismatch as an unstructured tool
 * failure, while this function returns the same `usage-error` outcome the CLI uses -
 * one vocabulary for a malformed call across both surfaces.
 */
import { isAbsolute } from "node:path";
import { isNonEmptyString, isRecord } from "../contracts/primitives.ts";

export interface ToolRequest {
  /** Absolute scenario path, or null when `catalogId` selected the file. */
  readonly scenarioPath: string | null;
  readonly catalogId: string | null;
  readonly caseName: string | null;
  readonly cwd: string | null;
}

export type ToolRequestRead = { readonly ok: true; readonly request: ToolRequest } | { readonly ok: false; readonly message: string };

function refuse(message: string): ToolRequestRead {
  return { ok: false, message };
}

export function readToolRequest(params: unknown, toolName: string): ToolRequestRead {
  if (!isRecord(params)) return refuse(`${toolName} expects an object with a "scenario" or a "catalogId" field`);
  const scenario = params["scenario"];
  const catalogId = params["catalogId"];
  if (scenario !== undefined && catalogId !== undefined) {
    return refuse("`scenario` and `catalogId` are mutually exclusive: give exactly one, so the run has one content identity");
  }
  if (scenario === undefined && catalogId === undefined) {
    return refuse("`scenario` (an absolute path) or `catalogId` (<family>/<name>) is required");
  }
  if (scenario !== undefined && !isNonEmptyString(scenario)) {
    return refuse("`scenario` must be a non-empty absolute path to a scenario file");
  }
  if (catalogId !== undefined && !isNonEmptyString(catalogId)) {
    return refuse("`catalogId` must be a non-empty <family>/<name> reference");
  }
  const caseName = params["case"];
  if (caseName !== undefined && (!isNonEmptyString(caseName) || caseName.trim() === "")) {
    return refuse("`case` must be a non-empty case name when present");
  }
  const context = params["context"];
  let cwd: string | null = null;
  if (context !== undefined && context !== null) {
    if (!isRecord(context)) return refuse("`context` must be an object when present");
    const requested = context["cwd"];
    if (requested !== undefined) {
      if (!isNonEmptyString(requested) || !isAbsolute(requested)) {
        return refuse(`context.cwd must be an absolute path, got ${JSON.stringify(requested)}`);
      }
      cwd = requested;
    }
  }
  return {
    ok: true,
    request: {
      scenarioPath: typeof scenario === "string" ? scenario : null,
      catalogId: typeof catalogId === "string" ? catalogId : null,
      caseName: typeof caseName === "string" ? caseName : null,
      cwd,
    },
  };
}
