/**
 * The structured `runtimeProbe` contract (pi-workflow-simulator#99; oracle #95/9955 Q4).
 *
 * An exception is a claim that something *outside the static census* reaches an export.
 * That claim is only worth reviewing when it is executable and when it names the exact
 * consumers it covers, so the ledger carries, per exception:
 *
 * - `argv`: a program and its arguments. A shell string is refused by shape, because a
 *   shell string is not reproducible (quoting, globbing, redirection) and cannot be run
 *   without spawning a shell, which the guard never does.
 * - `expectExit`: the exit status the probe must produce. A probe that "ran" but failed
 *   proves nothing about the runtime path.
 * - `timeout`: a bounded budget in milliseconds, so a hanging probe fails the gate instead
 *   of blocking CI.
 * - `consumers`: stable consumer identifiers (`package.json#scripts.<name>`). The guard
 *   derives the real set from the tree and compares it with this list in both directions.
 *
 * The grammar of a consumer identifier is deliberately narrow: the derivation below only
 * understands package.json scripts, so a wider grammar would let an entry claim a consumer
 * nothing could ever verify. Widening it is a separate, reviewable change.
 */
import { diagnostic } from "./errors.mjs";
import { isNonEmptyString, isPlainObject, rejectUnknownKeys } from "./schema.mjs";

const PROBE_KEYS = ["argv", "expectExit", "timeout", "consumers"];
const CONSUMER_ID = /^package\.json#scripts\.[A-Za-z0-9:_.-]+$/u;
/** One minute would already fail a gate; ten minutes is the outer bound a reviewer accepts. */
const MAX_TIMEOUT_MS = 600_000;
const MAX_EXIT = 255;

/** @param {string} script */
export function consumerIdForScript(script) {
  return `package.json#scripts.${script}`;
}

/**
 * @param {unknown} value
 * @param {string} where
 * @returns {{ ok: true, value: { argv: string[], expectExit: number, timeout: number, consumers: string[] } } | { ok: false, diagnostics: object[] }}
 */
export function validateRuntimeProbe(value, where) {
  const probeWhere = `${where}.runtimeProbe`;
  if (!isPlainObject(value)) {
    return {
      ok: false,
      diagnostics: [
        diagnostic("REGISTRY_SCHEMA_INVALID", `${probeWhere} must be an object; a shell string is not runtime evidence`, {
          where: probeWhere,
          field: "runtimeProbe",
        }),
      ],
    };
  }
  const diagnostics = rejectUnknownKeys(PROBE_KEYS, value, probeWhere);

  if (!Array.isArray(value.argv) || value.argv.length === 0 || value.argv.some((item) => !isNonEmptyString(item))) {
    diagnostics.push(
      diagnostic("REGISTRY_SCHEMA_INVALID", `${probeWhere}.argv must be a non-empty array of non-empty strings; a shell string is forbidden`, {
        where: probeWhere,
        field: "argv",
      }),
    );
  } else if (value.argv[0] !== "node") {
    diagnostics.push(
      diagnostic("REGISTRY_SCHEMA_INVALID", `${probeWhere}.argv[0] must be "node": a probe executes a program directly, never through a shell`, {
        where: probeWhere,
        field: "argv[0]",
        argv0: value.argv[0],
      }),
    );
  }

  if (!Number.isInteger(value.expectExit) || value.expectExit < 0 || value.expectExit > MAX_EXIT) {
    diagnostics.push(
      diagnostic("REGISTRY_SCHEMA_INVALID", `${probeWhere}.expectExit must be an exit status between 0 and ${MAX_EXIT}`, {
        where: probeWhere,
        field: "expectExit",
        expectExit: value.expectExit,
      }),
    );
  }
  if (!Number.isInteger(value.timeout) || value.timeout < 1 || value.timeout > MAX_TIMEOUT_MS) {
    diagnostics.push(
      diagnostic("REGISTRY_SCHEMA_INVALID", `${probeWhere}.timeout must be an integer between 1 and ${MAX_TIMEOUT_MS} ms`, {
        where: probeWhere,
        field: "timeout",
        timeout: value.timeout,
      }),
    );
  }

  if (!Array.isArray(value.consumers) || value.consumers.length === 0) {
    diagnostics.push(
      diagnostic("REGISTRY_SCHEMA_INVALID", `${probeWhere}.consumers must be a non-empty array of consumer identifiers`, {
        where: probeWhere,
        field: "consumers",
      }),
    );
  } else {
    const bad = value.consumers.filter((item) => !isNonEmptyString(item) || !CONSUMER_ID.test(item));
    if (bad.length > 0) {
      diagnostics.push(
        diagnostic("REGISTRY_SCHEMA_INVALID", `${probeWhere}.consumers holds an identifier nothing can verify`, {
          where: probeWhere,
          field: "consumers",
          illegal: bad,
          grammar: "package.json#scripts.<script name>",
        }),
      );
    }
    const duplicates = value.consumers.filter((item, index) => value.consumers.indexOf(item) !== index);
    if (duplicates.length > 0) {
      diagnostics.push(
        diagnostic("REGISTRY_SCHEMA_INVALID", `${probeWhere}.consumers names the same consumer twice`, {
          where: probeWhere,
          field: "consumers",
          duplicates: [...new Set(duplicates)],
        }),
      );
    }
  }

  if (diagnostics.length > 0) return { ok: false, diagnostics };
  return {
    ok: true,
    value: {
      argv: [...value.argv],
      expectExit: value.expectExit,
      timeout: value.timeout,
      consumers: [...new Set(value.consumers)].sort(),
    },
  };
}
