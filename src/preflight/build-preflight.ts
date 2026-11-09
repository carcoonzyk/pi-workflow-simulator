/**
 * Preflight stub owned by lane A0 (pi-workflow-simulator#11).
 *
 * A3 (pi-workflow-simulator#14) replaces this body with the real preflight:
 * read-only agent discovery, args normalisation, static validation, spawn
 * budget, target/scenario digests and compatibility-source locking.
 *
 * Until then the only honest behaviour is to refuse. Returning a partial or
 * optimistic `PreflightResult` here would be exactly the silent-degradation
 * false green that the design forbids.
 */
export class NotImplementedError extends Error {
  constructor(feature: string, owner: string) {
    super(`${feature} is not implemented in this lane; implementation is owned by ${owner}.`);
    this.name = "NotImplementedError";
  }
}

export function buildPreflight(): never {
  throw new NotImplementedError("buildPreflight", "pi-workflow-simulator#14 (A3)");
}
