/**
 * Every authored scenario module, imported statically (C1, pi-workflow-simulator#24;
 * R7/R8 added by #28).
 *
 * Static on purpose: this project bans unresolved dynamic specifiers
 * (`test/guards/dispatch-scanner.ts`), so the coverage census in
 * `incident-ledger.test.ts` enumerates the directory tree and *classifies* it,
 * instead of importing whatever it happens to find. A new scenario module therefore
 * has to be registered in the ledger (or declared as a shared helper), and a stale
 * entry fails the same census from the other side.
 */
import type { ScenarioDefinition } from "../../src/contracts/scenario.ts";
import dR1Defect from "../../scenarios/r1/defect-retry-loses-context.ts";
import dR1Fix from "../../scenarios/r1/fix-retry-carries-context.ts";
import dR2Control from "../../scenarios/r2/control-delivered-still-passes.ts";
import dR2Defect from "../../scenarios/r2/defect-undelivered-counted-as-passed.ts";
import dR2Fix from "../../scenarios/r2/fix-undelivered-not-counted.ts";
import dR3Control from "../../scenarios/r3/control-timeout-already-infra.ts";
import dR3Defect from "../../scenarios/r3/defect-truncation-burns-round.ts";
import dR3Fix from "../../scenarios/r3/fix-truncation-is-infra.ts";
import dR4Defect from "../../scenarios/r4/defect-wrong-denominator.ts";
import dR4Fix from "../../scenarios/r4/fix-denominator-excludes-skipped.ts";
import dR5Stop from "../../scenarios/r5/stop-ledger.ts";
import dR5StopNo from "../../scenarios/r5/stop-no-ledger.ts";
import dR5Timeout from "../../scenarios/r5/timeout-ledger.ts";
import dR5TimeoutNo from "../../scenarios/r5/timeout-no-ledger.ts";
import dR6Different from "../../scenarios/r6/different-cwd.ts";
import dR6Overlap from "../../scenarios/r6/same-cwd-overlap.ts";
import dR6ReadOnly from "../../scenarios/r6/read-only-overlap.ts";
import dR6Serial from "../../scenarios/r6/serial-same-cwd.ts";
import dR7ControlConflict from "../../scenarios/r7/control-conflicting-lines.ts";
import dR7ControlDecorated from "../../scenarios/r7/control-decorated-verdict-line.ts";
import dR7ControlMissing from "../../scenarios/r7/control-missing-verdict.ts";
import dR7ControlQuotedPass from "../../scenarios/r7/control-quoted-pass.ts";
import dR7Defect from "../../scenarios/r7/defect-verdict-quoted-fail.ts";
import dR7Fix from "../../scenarios/r7/fix-verdict-line-only.ts";
import dR8ControlPass from "../../scenarios/r8/control-pass-first-round.ts";
import dR8Defect from "../../scenarios/r8/defect-prompt-budget-missing.ts";
import dR8Fix from "../../scenarios/r8/fix-bounded-rounds-exhausted.ts";

/** Repo-relative scenario path -> the module's own definition. */
export const SCENARIO_MODULES: ReadonlyMap<string, ScenarioDefinition> = new Map([
  ["scenarios/r1/defect-retry-loses-context.ts", dR1Defect],
  ["scenarios/r1/fix-retry-carries-context.ts", dR1Fix],
  ["scenarios/r2/defect-undelivered-counted-as-passed.ts", dR2Defect],
  ["scenarios/r2/fix-undelivered-not-counted.ts", dR2Fix],
  ["scenarios/r2/control-delivered-still-passes.ts", dR2Control],
  ["scenarios/r3/defect-truncation-burns-round.ts", dR3Defect],
  ["scenarios/r3/fix-truncation-is-infra.ts", dR3Fix],
  ["scenarios/r3/control-timeout-already-infra.ts", dR3Control],
  ["scenarios/r4/defect-wrong-denominator.ts", dR4Defect],
  ["scenarios/r4/fix-denominator-excludes-skipped.ts", dR4Fix],
  ["scenarios/r5/stop-ledger.ts", dR5Stop],
  ["scenarios/r5/stop-no-ledger.ts", dR5StopNo],
  ["scenarios/r5/timeout-ledger.ts", dR5Timeout],
  ["scenarios/r5/timeout-no-ledger.ts", dR5TimeoutNo],
  ["scenarios/r6/same-cwd-overlap.ts", dR6Overlap],
  ["scenarios/r6/different-cwd.ts", dR6Different],
  ["scenarios/r6/read-only-overlap.ts", dR6ReadOnly],
  ["scenarios/r6/serial-same-cwd.ts", dR6Serial],
  ["scenarios/r7/defect-verdict-quoted-fail.ts", dR7Defect],
  ["scenarios/r7/fix-verdict-line-only.ts", dR7Fix],
  ["scenarios/r7/control-quoted-pass.ts", dR7ControlQuotedPass],
  ["scenarios/r7/control-conflicting-lines.ts", dR7ControlConflict],
  ["scenarios/r7/control-decorated-verdict-line.ts", dR7ControlDecorated],
  ["scenarios/r7/control-missing-verdict.ts", dR7ControlMissing],
  ["scenarios/r8/defect-prompt-budget-missing.ts", dR8Defect],
  ["scenarios/r8/fix-bounded-rounds-exhausted.ts", dR8Fix],
  ["scenarios/r8/control-pass-first-round.ts", dR8ControlPass],
]);
