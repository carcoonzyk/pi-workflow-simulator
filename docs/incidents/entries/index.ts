/**
 * Every incident in ledger order: the six first-batch entries (C1,
 * pi-workflow-simulator#24) followed by the v0.2 additions (R7/R8,
 * pi-workflow-simulator#28).
 */
import type { LedgerIncident, LedgerLeg } from "../types.ts";
import { R1 } from "./r1.ts";
import { R7 } from "./r7.ts";
import { R8 } from "./r8.ts";
import { R2 } from "./r2.ts";
import { R3 } from "./r3.ts";
import { R4 } from "./r4.ts";
import { R5 } from "./r5.ts";
import { R6 } from "./r6.ts";

/** Every incident, one entry per corpus batch item. */
export const INCIDENTS: readonly LedgerIncident[] = [R1, R2, R3, R4, R5, R6, R7, R8];

/** Every leg of every incident, in ledger order. */
export const ALL_LEGS: readonly LedgerLeg[] = INCIDENTS.flatMap((incident) => incident.legs);
