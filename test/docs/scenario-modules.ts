/**
 * The eighteen authored scenario modules, imported statically (C1,
 * pi-workflow-simulator#24).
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
]);
