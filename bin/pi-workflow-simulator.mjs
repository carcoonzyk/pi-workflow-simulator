#!/usr/bin/env node
/**
 * Bin launcher (lane B2, pi-workflow-simulator#20 item 2).
 *
 * Deliberately tiny: it hands argv to the CLI and nothing else. No parsing, no
 * module loading and no exit-code arithmetic live here, because everything this
 * file could decide would be a second place for the CLI's contract to drift.
 *
 * It also stays out of `src/`, so the no-real-dispatch guard's domain is unchanged.
 * Since the hard cutover (pi-workflow-simulator#68) there is no dynamic import anywhere
 * in `src/` - the scenario-module loader that used to be pinned there is deleted,
 * together with its ESM cache defect (#36) - so this launcher and the CLI it delegates
 * to are both measured rather than exempted. `test/cli/launcher.test.ts` scans this
 * directory with the same AST scanner and requires zero findings.
 */
import { main } from "../src/cli/index.ts";

process.exitCode = await main(process.argv.slice(2));
