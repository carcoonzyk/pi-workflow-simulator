#!/usr/bin/env node
/**
 * Bin launcher (lane B2, pi-workflow-simulator#20 item 2).
 *
 * Deliberately tiny: it hands argv to the CLI and nothing else. No parsing, no
 * module loading and no exit-code arithmetic live here, because everything this
 * file could decide would be a second place for the CLI's contract to drift.
 *
 * It also stays out of `src/`, so the no-real-dispatch guard's domain is unchanged:
 * the one dynamic import of this package lives in `src/cli/load-scenario.ts`, where
 * the guard can pin it. `test/cli/launcher.test.ts` scans this directory with the
 * same AST scanner and requires zero findings, so the launcher is measured rather
 * than merely unexamined.
 */
import { main } from "../src/cli/index.ts";

process.exitCode = await main(process.argv.slice(2));
