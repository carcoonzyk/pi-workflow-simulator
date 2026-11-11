/**
 * Scenario identity validation for ReportV2 (identity #42 section 1).
 *
 * The five fields are a closed set: `{path, contractVersion, sha256, sourceKind,
 * reference}`. A sixth field - `draftRevision`, `catalogVersion`, anything that
 * would let a document claim its own revision - is refused, because the content
 * sha *is* the revision and the plugin version is `runtime.version`.
 *
 * `path` is required in a report and forbidden in a sanitized copy; the caller says
 * which, so "the path was removed" and "the path was never there" stay different
 * facts instead of one permissive check.
 */
import { isAbsolutePath, isRecord, isSha256Hex } from "../../contracts/primitives.ts";
import type { ContractProblem } from "../../contracts/validation-result.ts";
import { SCENARIO_OR_CASE_REFERENCE_PATTERN } from "../../scenario/compile/reference.ts";
import { JSON_SCENARIO_SOURCE_KINDS } from "../../scenario/json/types.ts";

/** The closed field set, in the order a report writes it. */
export const SCENARIO_IDENTITY_V2_FIELDS = ["path", "contractVersion", "sha256", "sourceKind", "reference"] as const;

const REFERENCE = new RegExp(SCENARIO_OR_CASE_REFERENCE_PATTERN, "u");

/** One identity as contract problems; `path` is the pointer prefix (`scenario` or `preflight.scenario`). */
export function validateScenarioIdentityV2(value: unknown, path: string, requirePath: boolean): readonly ContractProblem[] {
  if (!isRecord(value)) return [{ path, message: "must be an object carrying the scenario identity" }];
  const problems: ContractProblem[] = [];
  const fields: readonly string[] = SCENARIO_IDENTITY_V2_FIELDS;
  for (const key of Object.keys(value)) {
    if (!fields.includes(key)) problems.push({ path: `${path}.${key}`, message: "is not a scenario identity field; a self-reported revision is refused" });
  }
  if (value["contractVersion"] !== 2) problems.push({ path: `${path}.contractVersion`, message: "must be the JSON scenario contract version 2" });
  if (!isSha256Hex(value["sha256"])) problems.push({ path: `${path}.sha256`, message: "must be a lowercase sha256 hex digest" });
  const sourceKind = value["sourceKind"];
  if (typeof sourceKind !== "string" || !(JSON_SCENARIO_SOURCE_KINDS as readonly string[]).includes(sourceKind)) {
    problems.push({ path: `${path}.sourceKind`, message: `must be one of ${JSON_SCENARIO_SOURCE_KINDS.join(", ")}` });
  }
  if (typeof value["reference"] !== "string" || !REFERENCE.test(value["reference"])) {
    problems.push({ path: `${path}.reference`, message: "must be <family>/<name> or <family>/<carrier>--<case> with kebab-case segments" });
  }
  const location = value["path"];
  if (location === undefined) {
    if (requirePath) problems.push({ path: `${path}.path`, message: "must be the realpath of the scenario file that was read" });
  } else if (!isAbsolutePath(location)) {
    problems.push({ path: `${path}.path`, message: "must be an absolute realpath" });
  }
  return problems;
}
