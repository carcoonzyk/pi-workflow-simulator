#!/usr/bin/env node
/**
 * `npm run gate:repeat [runs]` - run the full gate N times and require one outcome
 * (pi-workflow-simulator#70, invariant 1; ticket #66 item B3).
 *
 * Why this exists at all: this repository's whole value is "the verdict is decided by
 * the bytes on disk". A single green gate was observed red twice on unrelated timing
 * races, which means "gate was green once" is not evidence. Repeating the whole gate
 * and comparing exits *and* counts turns that into a measurement: any drift is a named
 * refusal, not a re-run.
 *
 * Exit codes: 0 all runs identical and green; 1 a run drifted or failed; 2 a usage
 * error (a count that is not a positive integer, or an unknown flag).
 *
 * The comparison itself lives in `gate-repeat-summary.mjs` and is unit-guarded
 * (`test/guards/gate-repeat.test.ts`), so "the runner detects drift" is a tested fact
 * rather than a claim about this file.
 */
import { spawnSync } from "node:child_process";
import { compareRuns, formatSummary, summarize } from "./gate-repeat-summary.ts";

const DEFAULT_RUNS = 3;
const MAX_RUNS = 10;
const GATE = ["run", "gate"];

function usage(message) {
  process.stderr.write(
    `${message}\nusage: npm run gate:repeat [runs]   (2..${String(MAX_RUNS)}, default ${String(DEFAULT_RUNS)})\n`,
  );
  process.exitCode = 2;
}

function parseRuns(argv) {
  if (argv.length === 0) return DEFAULT_RUNS;
  if (argv.length > 1) {
    usage(`gate:repeat takes one argument, got ${String(argv.length)}: ${argv.join(" ")}`);
    return null;
  }
  const raw = argv[0];
  if (!/^[0-9]+$/u.test(raw ?? "")) {
    usage(`"${String(raw)}" is not a run count`);
    return null;
  }
  const runs = Number(raw);
  if (runs < 2 || runs > MAX_RUNS) {
    usage(`${String(runs)} runs is out of range`);
    return null;
  }
  return runs;
}

/** The last `lines` lines of a log, for a failure that has to be readable. */
function tail(text, lines) {
  const all = String(text).trimEnd().split("\n");
  return all.slice(Math.max(0, all.length - lines)).join("\n");
}

const runs = parseRuns(process.argv.slice(2));
if (runs !== null) {
  const results = [];
  for (let index = 1; index <= runs; index += 1) {
    const started = Date.now();
    const result = spawnSync("npm", GATE, { encoding: "utf8", maxBuffer: 512 * 1024 * 1024 });
    const elapsed = ((Date.now() - started) / 1000).toFixed(1);
    if (result.error !== undefined && result.error !== null) {
      process.stdout.write(
        `run ${String(index)}/${String(runs)}: could not start \`npm ${GATE.join(" ")}\`: ${result.error.message}\n`,
      );
      process.exitCode = 1;
      break;
    }
    const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
    const summary = summarize(output);
    results.push({ index, status: result.status, summary });
    process.stdout.write(
      `run ${String(index)}/${String(runs)}: exit ${String(result.status)} in ${elapsed}s (${formatSummary(summary)})\n`,
    );
    if (result.status !== 0) process.stdout.write(`${tail(output, 40)}\n`);
  }
  if (process.exitCode !== 1) {
    const verdict = compareRuns(results);
    if (!verdict.ok) {
      process.stderr.write(`gate:repeat FAILED: ${String(verdict.mismatch)}\n`);
      process.exitCode = 1;
    } else {
      const first = results[0];
      process.stdout.write(
        `gate:repeat OK: ${String(runs)} runs, one outcome (exit ${String(first.status)}, ${formatSummary(first.summary)})\n`,
      );
    }
  }
}
