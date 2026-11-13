/**
 * The versioned predicate registry (#39 Resolution sections 1 and 5; ticket #50).
 *
 * One closed set of fourteen predicates ships with the plugin (the eleven #39
 * published plus the three the W9/oracle2 ruling admitted). There is no session
 * registration point, no alias and no "same predicate, different name": a
 * scenario names a full `ID@version`, and anything unknown is refused at compile
 * time with the identifier echoed back (`compile.ts`).
 *
 * Three failure classes are kept apart, because their severity differs:
 *
 * - a broken *registry* (duplicate ID, malformed spec) is an internal defect and
 *   raises {@link PredicateRegistryError} while the module is built - it can never
 *   be caused by scenario data (#39: exit 4 analogue);
 * - an unknown ID/version is a *scenario* defect, refused during compilation;
 * - a predicate's own runtime fault is the only thing that may become a check
 *   `error` (`evaluate.ts`).
 */
import type { PredicateId, PredicateSpec } from "./types.ts";
import { isRecord } from "../contracts/primitives.ts";
import { computeRegistryDigest, type RegistryDigestEntry } from "./digest.ts";
import { sharedImplementationSources } from "./implementation-sources.ts";
import { LAUNCH_ORDER_SPECS } from "./builtins/launch-order.ts";
import { LAUNCH_FIELD_SPECS } from "./builtins/launch-fields.ts";
import { LAUNCH_TEXT_SPECS } from "./builtins/launch-text.ts";
import { RESULT_FACT_SPECS } from "./builtins/result-facts.ts";
import { PARTICIPANT_SPECS } from "./builtins/participants.ts";
import { LAUNCH_LIFECYCLE_SPECS } from "./builtins/launch-lifecycle.ts";
import { RUN_EXECUTION_SPECS } from "./builtins/run-execution.ts";

export type { PredicateSpec } from "./types.ts";

type RegistryLookup =
  | { readonly ok: true; readonly id: PredicateId; readonly spec: PredicateSpec }
  | { readonly ok: false; readonly code: "unknown-predicate" | "unknown-version"; readonly message: string };

type RegistryErrorCode = "duplicate-id" | "bad-spec";

/**
 * Registry-level defect: never derivable from scenario data, never a check record.
 *
 * Module-internal since pi-workflow-simulator#95: the published registry is built once
 * at module initialization, so reaching this class from outside would mean building a
 * second, private registry - which is exactly what "one closed set" forbids.
 */
class PredicateRegistryError extends Error {
  readonly code: RegistryErrorCode;

  constructor(code: RegistryErrorCode, message: string) {
    super(message);
    this.name = "PredicateRegistryError";
    this.code = code;
  }
}

export interface PredicateRegistry {
  readonly size: number;
  /** Sorted `ID@version` identities, for reports and censuses. */
  ids(): readonly string[];
  lookup(predicate: string): RegistryLookup;
  /** 64-hex digest over identities, schemas and implementation sources. */
  digest(): string;
}

function validateSpec(spec: PredicateSpec): void {
  if (typeof spec.name !== "string" || spec.name.trim() === "") {
    throw new PredicateRegistryError("bad-spec", "a predicate spec must carry a non-empty name");
  }
  if (spec.version !== 1) {
    throw new PredicateRegistryError("bad-spec", `predicate ${spec.name} declares version ${String(spec.version)}; v1 is the only published version`);
  }
  if (!isRecord(spec.params)) {
    throw new PredicateRegistryError("bad-spec", `predicate ${spec.name} has no params schema`);
  }
  if (typeof spec.evaluate !== "function") {
    throw new PredicateRegistryError("bad-spec", `predicate ${spec.name} has no evaluate function`);
  }
}

function digestEntryOf(spec: PredicateSpec): RegistryDigestEntry {
  const implementation = [spec.evaluate.toString()];
  if (spec.refine !== undefined) implementation.push(spec.refine.toString());
  implementation.push(...sharedImplementationSources());
  return { id: spec.name, version: spec.version, schema: spec.params, implementation };
}

/**
 * Assembles a registry. Duplicate *names* are refused even when the versions
 * differ, because `#39` publishes exactly one version per predicate: a second
 * version would need its own review, digest bump and differential evidence, and
 * silently accepting `@2` here would let it in through the back door.
 */
function createRegistry(specs: readonly PredicateSpec[]): PredicateRegistry {
  const byName = new Map<string, PredicateSpec>();
  const byId = new Map<string, { readonly id: PredicateId; readonly spec: PredicateSpec }>();
  for (const spec of specs) {
    validateSpec(spec);
    const existing = byName.get(spec.name);
    if (existing !== undefined) {
      throw new PredicateRegistryError(
        "duplicate-id",
        `predicate ${spec.name} is registered twice (@${existing.version} and @${spec.version}); a predicate identity must be unique`,
      );
    }
    byName.set(spec.name, spec);
    const fullId = `${spec.name}@${spec.version}`;
    byId.set(fullId, { id: fullId as PredicateId, spec });
  }
  const digest = computeRegistryDigest([...byId.values()].map((entry) => digestEntryOf(entry.spec)));
  const ids = [...byId.keys()].sort();

  return {
    size: byId.size,
    ids: () => [...ids],
    lookup: (predicate) => lookupIn(byName, byId, predicate),
    digest: () => digest,
  };
}

function lookupIn(
  byName: ReadonlyMap<string, PredicateSpec>,
  byId: ReadonlyMap<string, { readonly id: PredicateId; readonly spec: PredicateSpec }>,
  predicate: string,
): RegistryLookup {
  const at = predicate.lastIndexOf("@");
  if (at <= 0) {
    return {
      ok: false,
      code: "unknown-predicate",
      message: `predicate '${predicate}' does not carry an ID@version identity; every check must name one, e.g. launch.count@1`,
    };
  }
  const name = predicate.slice(0, at);
  const versionText = predicate.slice(at + 1);
  const version = Number(versionText);
  const known = byName.get(name);
  if (known === undefined) {
    return {
      ok: false,
      code: "unknown-predicate",
      message: `unknown predicate '${name}'; the registry publishes ${[...byName.keys()].sort().join(", ")}`,
    };
  }
  if (!Number.isInteger(version) || version < 1) {
    return {
      ok: false,
      code: "unknown-version",
      message: `predicate '${name}' declares version '${versionText}', which is not a positive integer version; available: @${known.version}`,
    };
  }
  const found = byId.get(`${name}@${version}`);
  if (found === undefined) {
    return {
      ok: false,
      code: "unknown-version",
      message: `predicate '${name}' has no version @${version}; available: @${known.version}`,
    };
  }
  return { ok: true, id: found.id, spec: found.spec };
}

/**
 * The published set. Everything the plugin ships, in one place.
 *
 * Module-internal since pi-workflow-simulator#95: it exists to be handed to
 * `createRegistry` once, and the census reads the result (`PREDICATE_REGISTRY.ids()`,
 * `lookup()`, `digest()`) instead of the input list.
 */
const PREDICATE_SPECS: readonly PredicateSpec[] = [
  ...LAUNCH_ORDER_SPECS,
  ...LAUNCH_FIELD_SPECS,
  ...LAUNCH_TEXT_SPECS,
  ...RESULT_FACT_SPECS,
  ...PARTICIPANT_SPECS,
  ...LAUNCH_LIFECYCLE_SPECS,
  ...RUN_EXECUTION_SPECS,
];

/** Single shared instance; `createRegistry` exists for the registry's own tests. */
export const PREDICATE_REGISTRY: PredicateRegistry = createRegistry(PREDICATE_SPECS);
