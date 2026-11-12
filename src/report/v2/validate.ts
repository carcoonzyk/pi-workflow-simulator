/**
 * Pure ReportV2 validator (identity #42 sections 3-4).
 *
 * Two things make ReportV2 different from ReportV1 and both are checked here, not
 * in a reader:
 *
 * 1. the report and its preflight must carry the **same** identity object, deep
 *    equal - a report whose two copies disagree is the mixed-version evidence this
 *    ticket exists to prevent;
 * 2. the shared half (target/calls/controls/checks/execution/verdict/expectation/
 *    artifacts) is validated by the *existing* ReportV1 validator through a
 *    projection, so the V1 judgement rules ("PASS requires every check to pass",
 *    "expectation.matched agrees with the failed set", ...) have exactly one
 *    definition.
 *
 * The preflight is the one field that is *not* delegated to the V1 pass: it is
 * already validated once by {@link validatePreflightV2}, and letting the projection
 * validate it again would print every preflight problem twice.
 */
import { isRecord, isSha256Hex } from "../../contracts/primitives.ts";
import { validateReportV1 } from "../../contracts/report.ts";
import { contractProblems, type ContractProblem, type ContractValidationResult } from "../../contracts/validation-result.ts";
import { deepEqualJson } from "../../predicates/field-assertion.ts";
import { validateScenarioIdentityV2 } from "./identity.ts";
import { validatePreflightV2 } from "./preflight.ts";

/** The closed top-level field set of a ReportV2. */
export const REPORT_V2_FIELDS = [
  "reportSchemaVersion",
  "scenario",
  "target",
  "runtime",
  "preflight",
  "calls",
  "controls",
  "checks",
  "execution",
  "verdict",
  "expectation",
  "artifacts",
] as const;

/** A value no report can carry: the shared half is validated against it, not against the real scenario. */
const SCENARIO_HALF_ONLY = { path: "/scenario-identity-validated-separately", contractVersion: 1 } as const;

// The name grammar must accept every ID the registry publishes: `writes.no_overlap@1`
// is a registered predicate, and a validator narrower than the registry it guards
// makes a whole carrier class unwritable (found by the R6 migration, #63). The
// guard test `test/predicates/report-id-grammar.test.ts` pins the two together.
const PREDICATE_ID = /^[a-z][a-z0-9_-]*(?:\.[a-z][a-z0-9_-]*)*@[1-9][0-9]*$/u;

function checkRecords(value: unknown, problems: ContractProblem[]): void {
  if (!Array.isArray(value)) return; // the shared validator already refuses a non-array
  value.forEach((check, index) => {
    if (!isRecord(check)) return;
    const predicate = check["predicate"];
    if (typeof predicate !== "string" || !PREDICATE_ID.test(predicate)) {
      problems.push({ path: `checks[${index}].predicate`, message: "must be a registered ID@version such as launch.count@1" });
    }
  });
}

/**
 * A sanitized copy is not a report, and this validator is where that is measured:
 * it requires `scenario.path`, which the copy does not have. A ReportV1 is refused
 * by `reportSchemaVersion`; a ReportV2 with a removed path by its own identity block.
 */
export function validateReportV2(value: unknown): ContractValidationResult {
  if (!isRecord(value)) return contractProblems([{ path: "", message: "report must be an object" }]);
  const problems: ContractProblem[] = [];

  const fields: readonly string[] = REPORT_V2_FIELDS;
  for (const key of Object.keys(value)) {
    if (!fields.includes(key)) problems.push({ path: key, message: "is not a ReportV2 field" });
  }
  if (value["reportSchemaVersion"] !== 2) problems.push({ path: "reportSchemaVersion", message: "must be the report schema version 2" });

  problems.push(...validateScenarioIdentityV2(value["scenario"], "scenario", true));

  const runtime = value["runtime"];
  if (!isRecord(runtime)) problems.push({ path: "runtime", message: "must be an object" });
  else if (!isSha256Hex(runtime["predicateRegistryDigest"])) {
    problems.push({ path: "runtime.predicateRegistryDigest", message: "must be a lowercase sha256 hex digest" });
  }

  const preflight = value["preflight"];
  for (const problem of validatePreflightV2(preflight).problems) {
    problems.push({ path: problem.path === "" ? "preflight" : `preflight.${problem.path}`, message: problem.message });
  }
  if (isRecord(preflight) && !deepEqualJson(value["scenario"], preflight["scenario"])) {
    problems.push({ path: "scenario", message: "must be deep-equal to preflight.scenario: one run has one scenario identity" });
  }

  checkRecords(value["checks"], problems);

  const projected = {
    reportSchemaVersion: 1,
    scenario: SCENARIO_HALF_ONLY,
    target: value["target"],
    runtime: isRecord(runtime) ? { name: runtime["name"], version: runtime["version"], compatibilitySource: runtime["compatibilitySource"] } : runtime,
    preflight: isRecord(preflight) ? { ...preflight, scenario: SCENARIO_HALF_ONLY } : preflight,
    calls: value["calls"],
    controls: value["controls"],
    checks: value["checks"],
    execution: value["execution"],
    verdict: value["verdict"],
    expectation: value["expectation"],
    artifacts: value["artifacts"],
  };
  for (const problem of validateReportV1(projected).problems) {
    if (problem.path === "preflight" || problem.path.startsWith("preflight.")) continue;
    problems.push(problem);
  }
  return contractProblems(problems);
}
