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
 * - `consumers`: stable consumer identifiers. The grammar is closed to the three forms
 *   the guard can **derive** from the tree (pi-workflow-simulator#102):
 *     1. `package.json#scripts.<name>` - a script whose body carries the string dynamic
 *        import the static census cannot see;
 *     2. `package.json#pi.extensions.<index>` - the package's own extension route, and the
 *        only legal way to name a `dist` consumer: the route is mapped through
 *        `tsconfig.build.json` (outDir -> rootDir) back to the authored module, then along
 *        that module's re-export chain to the declaration;
 *     3. `file#<bin|tools|scripts>/<path>` - a first-party runtime file outside the census
 *        that imports or re-exports the symbol.
 *   A root that cannot be verified - `src/` (the census body the guard already measures),
 *   `test/` (not shipment evidence), `dist/` (a build mirror of `src/`) or anything
 *   unregistered - is refused by name with this grammar echoed back, because an identifier
 *   nothing can verify is a whitelist with extra steps (#87 D4).
 */
import { diagnostic } from "./errors.mjs";
import { isNonEmptyString, isPlainObject, rejectUnknownKeys } from "./schema.mjs";

const PROBE_KEYS = ["argv", "expectExit", "timeout", "consumers"];

/** The closed set of consumer forms, in the order the refusal echoes them. */
const CONSUMER_GRAMMAR = Object.freeze([
  "package.json#scripts.<script name>",
  "package.json#pi.extensions.<index>",
  "file#<bin|tools|scripts>/<repository-relative path>",
]);

/** The first-party runtime roots a `file#` consumer may name (never `src/`, never `test/`). */
export const FILE_CONSUMER_ROOTS = Object.freeze(["bin", "tools", "scripts"]);

const SCRIPT_CONSUMER = /^package\.json#scripts\.([A-Za-z0-9:_.-]+)$/u;
const EXTENSION_CONSUMER = /^package\.json#pi\.extensions\.(0|[1-9][0-9]*)$/u;
const FILE_CONSUMER = /^file#(.+)$/u;
const CONSUMER_PATH = /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/u;

/** Roots that exist but can never be a verdict about consumption, with the reason why. */
const REFUSED_ROOTS = Object.freeze({
  src: "the shipped tree is the census body: the guard already measures it, so naming it as a runtime consumer adds nothing to verify",
  test: "a test that imports the symbol is not shipment evidence (the production profile exists precisely to stop that)",
  dist: "dist is a build mirror of src: name the authored module (file#<root>/...) or the package.json route (package.json#pi.extensions.<index>)",
});

/** The legal grammar, for refusals that must echo it. */
function consumerGrammar() {
  return [...CONSUMER_GRAMMAR];
}

/**
 * Classify one consumer identifier.
 *
 * @param {unknown} id
 * @returns {{ ok: true, kind: "script" | "extension" | "file" } | { ok: false, message: string }}
 */
function validateConsumerId(id) {
  if (!isNonEmptyString(id)) return { ok: false, message: "a consumer identifier must be a non-empty string" };
  if (SCRIPT_CONSUMER.test(id)) return { ok: true, kind: "script" };
  if (EXTENSION_CONSUMER.test(id)) return { ok: true, kind: "extension" };
  const file = FILE_CONSUMER.exec(id);
  if (file !== null) {
    const path = file[1] ?? "";
    if (!CONSUMER_PATH.test(path) || path.startsWith("/") || path.includes("\\") || path.split("/").includes("..")) {
      return { ok: false, message: `${id} is not a normalised repository-relative path` };
    }
    const [root] = path.split("/");
    const refused = Object.prototype.hasOwnProperty.call(REFUSED_ROOTS, root ?? "") ? REFUSED_ROOTS[root ?? ""] : undefined;
    if (refused !== undefined) return { ok: false, message: `${id} is refused: ${refused}` };
    if (!FILE_CONSUMER_ROOTS.includes(root ?? "")) {
      return {
        ok: false,
        message: `${id} is not a registered consumer grammar: the file root "${String(root)}" is unregistered (registered roots: ${FILE_CONSUMER_ROOTS.join(", ")})`,
      };
    }
    return { ok: true, kind: "file" };
  }
  return { ok: false, message: `${id} is not a registered consumer grammar` };
}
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
    const bad = value.consumers.filter((item) => validateConsumerId(item).ok === false);
    if (bad.length > 0) {
      const reasons = bad.map((item) => validateConsumerId(item).message);
      diagnostics.push(
        diagnostic("REGISTRY_SCHEMA_INVALID", `${probeWhere}.consumers holds an identifier nothing can verify: ${reasons.join("; ")}`, {
          where: probeWhere,
          field: "consumers",
          illegal: bad,
          grammar: consumerGrammar(),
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
