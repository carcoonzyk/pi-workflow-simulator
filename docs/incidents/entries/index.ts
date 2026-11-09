/**
 * The six first-batch incidents, in design #6 order (C1, pi-workflow-simulator#24).
 */
import type { LedgerIncident, LedgerLeg } from "../types.ts";
import { R1 } from "./r1.ts";
import { R2 } from "./r2.ts";
import { R3 } from "./r3.ts";
import { R4 } from "./r4.ts";
import { R5 } from "./r5.ts";
import { R6 } from "./r6.ts";

/** Every incident, one entry per corpus batch item. */
export const INCIDENTS: readonly LedgerIncident[] = [R1, R2, R3, R4, R5, R6];

/** Every leg of every incident, in ledger order. */
export const ALL_LEGS: readonly LedgerLeg[] = INCIDENTS.flatMap((incident) => incident.legs);
