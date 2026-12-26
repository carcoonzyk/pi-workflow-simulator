/**
 * Exception runtime probes (pi-workflow-simulator#99; oracle #95/9955 Q4).
 *
 * The guard executes each audited `runtimeProbe` as a **read-only child process** and
 * compares the derived consumer set with the registered one in both directions. Two
 * stable codes carry the result:
 *
 * - `EXCEPTION_PROBE_FAILED`: the probe could not start, exceeded its declared timeout,
 *   or exited with anything other than `expectExit`. The diagnostic keeps the real exit
 *   status, the signal and a bounded tail of the child's own output, so "it failed" is
 *   never the whole answer.
 * - `STALE_EXCEPTION_CONSUMER`: the registered consumer set is not exactly the set the
 *   tree reaches the export through. Both directions are reported (`missing` = registered
 *   but not present in the tree, `extra` = present in the tree but not registered), which
 *   is what makes "remove just one of two equivalent consumers" fail by name (#95 N6).
 *
 * Execution rules: `shell: false` always (the schema refuses shell strings), the child runs
 * with the repository root as cwd, output is capped, and identical probes are executed once
 * per run - two exceptions that audit the same runtime path do not pay for it twice. The
 * probe is *read-only* by contract; a probe that writes would be a mutation of the tree it
 * is auditing, so the ledger contract forbids it and the registry documentation states it.
 */
import { spawnSync } from "node:child_process";

import { deriveConsumerSets } from "./consumers.mjs";
import { diagnostic } from "./errors.mjs";

const OUTPUT_TAIL = 600;
const MAX_BUFFER = 8 * 1024 * 1024;

/** @param {unknown} value */
function tail(value) {
  const text = String(value ?? "").trim();
  return text.length <= OUTPUT_TAIL ? text : `…${text.slice(-OUTPUT_TAIL)}`;
}

/**
 * Run one probe. The result is pure data so the report can show exactly what happened.
 *
 * @param {{ root: string, argv: readonly string[], expectExit: number, timeout: number }} input
 */
function executeProbe({ root, argv, expectExit, timeout }) {
  const result = spawnSync(argv[0] ?? "", argv.slice(1), {
    cwd: root,
    encoding: "utf8",
    timeout,
    killSignal: "SIGKILL",
    maxBuffer: MAX_BUFFER,
    shell: false,
    env: process.env,
  });
  const timedOut = result.error !== undefined && (result.error.code === "ETIMEDOUT" || result.signal === "SIGKILL");
  const exitCode = typeof result.status === "number" ? result.status : null;
  const signal = typeof result.signal === "string" ? result.signal : null;
  const reason =
    result.error === undefined
      ? null
      : timedOut
        ? `the probe did not finish within ${String(timeout)} ms`
        : `the probe could not be executed: ${result.error.code ?? result.error.message}`;
  const ok = reason === null && exitCode === expectExit;
  return {
    ok,
    reason,
    exitCode,
    signal,
    timedOut,
    stdoutTail: tail(result.stdout),
    stderrTail: tail(result.stderr),
  };
}

/**
 * @param {{ identity: string, registered: readonly string[], derived: { actual: string[], reasons: string[] } | undefined }} input
 */
function compareConsumers({ identity, registered, derived }) {
  const actual = derived?.actual ?? [];
  const registeredSet = new Set(registered);
  const actualSet = new Set(actual);
  const missing = [...registeredSet].filter((item) => !actualSet.has(item)).sort();
  const extra = [...actualSet].filter((item) => !registeredSet.has(item)).sort();
  const reasons = derived?.reasons ?? [];
  return {
    ok: missing.length === 0 && extra.length === 0,
    registered: [...registered].sort(),
    actual,
    missing,
    extra,
    reasons,
  };
}

/**
 * Execute every exception's probe and audit its consumer set.
 *
 * @param {{ root: string, exceptions: readonly object[] }} input
 * @returns {{ ok: boolean, results: object[], diagnostics: object[] }}
 */
export function runExceptionProbes({ root, exceptions }) {
  /** @type {object[]} */
  const diagnostics = [];
  /** @type {object[]} */
  const results = [];
  const consumers = deriveConsumerSets({ root, exceptions });
  /** @type {Map<string, object>} */
  const executed = new Map();
  for (const entry of exceptions) {
    const probe = entry.runtimeProbe;
    if (probe === undefined) {
      // The schema already refuses this; keeping the named refusal here means a loader
      // regression cannot turn "no runtime evidence" into a clean pass.
      diagnostics.push(
        diagnostic("EXCEPTION_PROBE_FAILED", "the exception declares no runtimeProbe", {
          identity: entry.identity,
          reason: "no runtimeProbe",
        }),
      );
      results.push({ identity: entry.identity, status: "failed", probe: null, consumers: null });
      continue;
    }
    const key = JSON.stringify([probe.argv, probe.expectExit, probe.timeout]);
    let run = executed.get(key);
    if (run === undefined) {
      run = executeProbe({ root, argv: probe.argv, expectExit: probe.expectExit, timeout: probe.timeout });
      executed.set(key, run);
    }
    if (run.ok === false) {
      diagnostics.push(
        diagnostic("EXCEPTION_PROBE_FAILED", "the exception's read-only runtime probe did not prove the runtime path", {
          identity: entry.identity,
          argv: [...probe.argv],
          expectExit: probe.expectExit,
          timeoutMs: probe.timeout,
          exitCode: run.exitCode,
          signal: run.signal,
          timedOut: run.timedOut,
          ...(run.reason === null ? {} : { reason: run.reason }),
          stdoutTail: run.stdoutTail,
          stderrTail: run.stderrTail,
        }),
      );
    }
    const derived = consumers.ok === true ? consumers.byIdentity.get(entry.identity) : undefined;
    const checked = compareConsumers({ identity: entry.identity, registered: probe.consumers, derived });
    if (consumers.ok === false) checked.reasons = [consumers.reason];
    if (checked.ok === false) {
      diagnostics.push(
        diagnostic("STALE_EXCEPTION_CONSUMER", "the registered runtime consumers are not exactly the consumers the tree has", {
          identity: entry.identity,
          registered: checked.registered,
          actual: checked.actual,
          missing: checked.missing,
          extra: checked.extra,
          ...(checked.reasons.length === 0 ? {} : { reasons: checked.reasons }),
        }),
      );
    }
    results.push({
      identity: entry.identity,
      status: run.ok === true && checked.ok === true ? "passed" : "failed",
      probe: {
        argv: [...probe.argv],
        expectExit: probe.expectExit,
        timeoutMs: probe.timeout,
        exitCode: run.exitCode,
        signal: run.signal,
        timedOut: run.timedOut,
      },
      consumers: checked,
    });
  }
  return { ok: results.every((item) => item.status === "passed"), results, diagnostics };
}
