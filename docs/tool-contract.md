# Tool contract (shared by both leaves)

The **single-source description of the output and error contract** of `simulate_workflow`
and `validate_workflow_scenario` (pi-workflow-simulator#116, decision #113). The two leaves
answer two questions - "replay and judge" and "validate the document without executing" -
but they make one promise to the caller: the same exit-code semantics, the same `isError`
derivation rule, and the same split between `details` and `structuredContent`.

This page states no slogans: every row corresponds to code, and
`test/docs/tool-contract.test.ts` reconciles it in both directions (a missing exit code, an
invented category or a fatter `details` list all turn the gate red), while
`test/extension/contract.test.ts` measures the same facts on real runs.

## 1. The five exit codes

| 退出码 | 类别 | isError | 语义 |
| --- | --- | --- | --- |
| 0 | expectation-matched | 否 | The replay finished and the verdict matches the scenario's expectation (`PASS` and `VIOLATION` are both possible; the expectation decides) |
| 1 | expectation-unmatched | 否 | The replay finished and the verdict differs from the expectation; **this is a successful simulation**, not a tool failure |
| 2 | usage-error, preflight-refused | 是 | Nothing ran: the call itself is invalid (two selectors, none, or a relative path), or preflight refused it by name (input bytes, directory, target digest) |
| 3 | unsupported | 否 | The run reached an unmodelled capability; `UNSUPPORTED` is a verdict, not a failure, and a scenario that expects it still yields `expectationMatched: true` |
| 4 | simulation-error, report-failed | 是 | No trustworthy evidence: the runner or the checker itself failed (`simulation-error`), or the verdict holds but the evidence could not be written (`report-failed`) |

The five codes are not a hand-written list: `SIMULATION_EXIT_CODES` is derived from the
category table (`CATEGORY_EXIT_CODES`), so a code no category produces cannot appear in
the schema, and a newly added category joins the vocabulary automatically.

## 2. Which exit codes each leaf advertises

| 叶 | 退出码枚举 | 输出 schema 单源 |
| --- | --- | --- |
| simulate_workflow | 0, 1, 2, 3, 4 | `STRUCTURED_OUTCOME_FIELDS` + `OUTCOME_FIELD_SCHEMAS` (`src/extension/schemas.ts`) |
| validate_workflow_scenario | 0, 2, 4 | `VALIDATE_OUTCOME_FIELDS` + `VALIDATE_FIELD_SCHEMAS` (same module) |

validate advertises only the three codes it can really produce
(`VALIDATION_EXIT_CODES`): it has no verdict, so it cannot produce 1 or 3.

## 3. The `isError` derivation rule

`isError` is derived from the exit code and nothing else: **exit code in {2, 4} =>
`isError: true`**, the rest (0 / 1 / 3) => `false` (`FAILING_EXIT_CODES` is the single
vocabulary for this rule, and `isFailingExitCode()` is its single implementation). The
criterion is not "does it look good", but **does the caller get an answer it can use**:

- exit 2 ran nothing and exit 4 has no trustworthy evidence, so the caller should receive a
  failed tool call;
- exit 1's `VIOLATION` is the **product** of a simulation (it is the expected answer when
  reproducing a known defect precisely), and marking it a tool failure would merge
  "reproduction succeeded" with "the tool is broken";
- exit 3's `UNSUPPORTED` is a fact about the modelling boundary, not a fault.

The validate leaf has one additional self-check: when `validateValidationOutcome()` finds
its own product inconsistent it also sets `isError: true` and names the problem in the text.
That is "the checker may not deceive itself"; it does not change the exit-code rule above.

## 4. How `details` and `structuredContent` split the work

| 叶 | details 字段 | 省略字段 |
| --- | --- | --- |
| simulate_workflow | outcomeCategory, exitCode, verdict, expectationMatched, scenarioIdentity, artifacts, message | issues, failedChecks, faultCodes, checks, calls |
| validate_workflow_scenario | status, exitCode, scenarioIdentity, message | issues |

- **`structuredContent` = the complete payload code reads**: a closed schema
  (`additionalProperties: false`) whose field set and field table both come from
  `closedOutputSchema()` generated from the same field table; a Codemode script reads
  fields and never parses natural language.
- **`details` = the cheap UI rendering**: the same field table **minus the diagnostic
  detail**. `details` is not a second source of truth - it is a projection of the same
  facts, generated in one place by `makeDetails()`, and both leaves and every branch (usage
  error, preflight refusal, real run) go through that one function.
- Omissions are registered by name (`SIMULATION_DETAILS_OMITTED` /
  `VALIDATE_DETAILS_OMITTED`), so **adding a field to the table while forgetting the
  details omission is a type error** (the projection is a mapped type "table minus
  omissions"), not a silent runtime thinning.
- The omission criterion is "who reads it": `issues` / `failedChecks` / `faultCodes` /
  `checks` / `calls` are report and diagnostic detail; to bring them into a model context,
  point at `artifacts.reportPath` instead of stuffing the whole trace into the tool result.

## 5. `faultCodes` and the "fault class"

| 事实 | 取值 |
| --- | --- |
| 故障类（faultCodes 可非空） | simulation-error, report-failed |
| 故障类之外 | faultCodes 恒为空 (a payload is allowed only when faultCategoryViolation is null) |

`faultCodes` comes from the kernel (the `pi-subagents` runner fault); this repository does
not close its value set - that closure responsibility belongs to the already-enumerated
`outcomeCategory`. The machine-checkable correspondence is a one-way instance assertion
plus a two-way class assertion:

- **Instance**: non-empty `faultCodes` => `outcomeCategory` is in the fault class. The
  reverse does not hold per instance: a clean exit-4 (`crashed()`, a check error, a
  watchdog timeout) carries no fault code, and asserting "a fault category always has a
  fault code" would wrongly convict it.
- **Class**: the fault class = the two exit-4 categories (`FAULT_OUTCOME_CATEGORIES` is
  derived from the exit code); every member has a **real producer that carries a fault**,
  and every real run outside the fault class has `faultCodes: []`. This is reconciled in
  both directions by `test/extension/contract.test.ts` with five exit legs plus one real
  write failure, not by examples.

## 6. Single-source locations

| 事实 | 单源位置 |
| --- | --- |
| Category vocabulary and exit-code table | src/report/outcome.ts:28 |
| Exit-code vocabulary (derived) | src/report/outcome.ts:72 |
| isError vocabulary | src/report/outcome.ts:79 |
| isError derivation (single implementation) | src/report/outcome.ts:85 |
| Fault class (derived) | src/report/outcome.ts:97 |
| Fault-class assertion | src/report/outcome.ts:113 |
| simulate payload field table | src/extension/schemas.ts:67 |
| validate payload field table | src/extension/schemas.ts:114 |
| validate exit-code vocabulary | src/report/v2/validation-outcome.ts:30 |
| details omissions (both leaves) | src/extension/details.ts:30 |
| details renderers (projection of the field table) | src/extension/details.ts:41 |
| details projection (single entry) | src/extension/details.ts:70 |
| details call site of both leaves | src/extension/tool.ts:120 |

The parameter layer of both leaves follows the same rule: the selector (`scenario` and
`catalogId` are mutually exclusive), `case` and `context.cwd` are declared in one place,
and mutual exclusion is enforced by `readToolRequest()` - not by a schema `oneOf` that
would turn the host's validation failure into an unstructured tool error.
