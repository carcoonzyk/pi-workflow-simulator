import type { LaunchOutcome, LaunchRequest } from "../../src/contracts/launch.ts";
import { deferred, programmableLaunch, type Deferred } from "../support/programmable-launch.ts";
import { tableLaunch, type TableEntry } from "../support/table-launch.ts";
import type { Leg } from "./harness.ts";

/**
 * The two legs, built from the fixtures the ticket names (pi-workflow-simulator#14
 * item 3): the reference leg is `test/support/programmable-launch.ts` driven by
 * plain per-case code, the simulation leg is `test/support/table-launch.ts`
 * driven by data only.
 *
 * Why two reference constructors: a case that controls completion order needs the
 * responder held open until the test says so, and a case that does not control
 * order must NOT be held open - a gated launch nothing ever settles leaves the
 * kernel awaiting forever, and `node --test` has no per-test timeout of its own.
 * The auto-settling default makes the terminating path the default; gating is an
 * explicit, per-case request.
 */
export function referenceLeg(respond: (request: LaunchRequest) => LaunchOutcome): Leg {
  const programmable = programmableLaunch((request) => respond(request));
  return {
    launch: programmable.launch,
    launches: () => programmable.requests.map((request) => request.key),
    settle: () => {
      throw new Error("this reference leg settles every launch on its own; only a gated leg has a completion step");
    },
  };
}

/** Reference leg whose launches stay open until `settle(selector)` (order-control cases). */
export function gatedReferenceLeg(respond: (request: LaunchRequest) => LaunchOutcome): Leg {
  const gates = new Map<string, Deferred<void>>();
  const gateFor = (key: string): Deferred<void> => {
    const existing = gates.get(key);
    if (existing !== undefined) return existing;
    const created = deferred<void>();
    gates.set(key, created);
    return created;
  };
  const programmable = programmableLaunch(async (request) => {
    await gateFor(request.key).promise;
    return respond(request);
  });
  return {
    launch: programmable.launch,
    launches: () => programmable.requests.map((request) => request.key),
    settle: (selector) => gateFor(selector.split("@")[0] ?? selector).resolve(),
  };
}

/** A reference leg for scripts that never launch: any launch is a harness bug. */
export function nonLaunchingReference(): Leg {
  const programmable = programmableLaunch(() => {
    throw new Error("this differential case must not launch anything");
  });
  return {
    launch: programmable.launch,
    launches: () => programmable.requests.map((request) => request.key),
    settle: () => {
      throw new Error("a non-launching reference leg has no completion step");
    },
  };
}

export interface TableLeg {
  readonly leg: Leg;
  readonly table: ReturnType<typeof tableLaunch>;
}

export function simulationLeg(entries: readonly TableEntry[]): TableLeg {
  const table = tableLaunch(entries);
  return {
    table,
    leg: {
      launch: table.launch,
      launches: () => table.requests.map((request) => request.key),
      settle: (selector) => table.settle(selector),
    },
  };
}
