/**
 * Canonical census build state (pi-workflow-simulator#100; oracle #95/9982 Q2).
 *
 * The census measures whatever knip can resolve from `package.json`. knip only maps a
 * published target (`./dist/index.js`) back to its authored module when the compiled file
 * is on disk - its debug log prints `Source mapping dist/index.js → src/index.ts` only then.
 * So the *same* HEAD produced two different populations depending on whether the caller
 * had built first (measured at C1: default 57 with `dist`, 75 without), which violates the
 * reproducibility promise of ADR #89 section 5.
 *
 * The fix is a declared preparation contract, not a hash of the build output: the ledger
 * names *how* the measurement tree is prepared (`mode`, `command`, `outputDir`,
 * `requiredOutputs`), the entry runs that preparation before either profile is measured,
 * and an unprepared state is a named failure (`CENSUS_BUILD_STATE_UNAVAILABLE`) that skips
 * classification instead of picking one of the two populations.
 *
 * Three rules keep the receipt honest:
 *
 * 1. **clean-build is proven, not declared.** The guard plants a probe file inside
 *    `outputDir` and requires the command to remove it. A command that merely leaves a
 *    stale `dist` in place keeps the probe and is refused, so "prepared" cannot mean
 *    "the caller happened to have the required files".
 * 2. **every required output is re-checked.** A zero-byte or missing target is not a
 *    prepared state, because knip would silently fall back to the other population.
 * 3. **failure is named and closes the census.** The diagnostic carries the exit status,
 *    the argv and the missing paths; the pipeline records `diff: skipped`.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

import { diagnostic } from "./errors.mjs";

/** The only mode this repository declares; anything else is an unaudited measurement. */
const CENSUS_BUILD_MODE = "clean-build";

/** Probe file the clean build must remove; it also proves the guard wrote into `outputDir`. */
const CLEAN_PROBE = ".census-clean-build-probe";

/** Keys the contract may carry. Closed on purpose: a typo must not silently weaken a bind. */
const CONTRACT_KEYS = ["mode", "command", "outputDir", "requiredOutputs", "reason"];

/**
 * Validate the manifest's build contract.
 *
 * @param {unknown} contract
 * @param {string} [where]
 * @returns {object[]} diagnostics (empty when the contract is usable)
 */
export function validateCensusBuild(contract, where = "manifest.censusBuild") {
  /** @type {object[]} */
  const diagnostics = [];
  if (typeof contract !== "object" || contract === null || Array.isArray(contract)) {
    return [diagnostic("REGISTRY_SCHEMA_INVALID", `${where} must be an object`, { where })];
  }
  const record = /** @type {Record<string, unknown>} */ (contract);
  for (const key of Object.keys(record)) {
    if (!CONTRACT_KEYS.includes(key)) {
      diagnostics.push(
        diagnostic("REGISTRY_SCHEMA_INVALID", `unknown key '${key}' in ${where}`, { where, key, allowedKeys: CONTRACT_KEYS }),
      );
    }
  }
  if (record.mode !== CENSUS_BUILD_MODE) {
    diagnostics.push(
      diagnostic("REGISTRY_SCHEMA_INVALID", `${where}.mode must be "${CENSUS_BUILD_MODE}"`, { where, mode: record.mode }),
    );
  }
  const command = record.command;
  if (!Array.isArray(command) || command.length === 0 || command.some((part) => typeof part !== "string" || part.trim().length === 0)) {
    diagnostics.push(diagnostic("REGISTRY_SCHEMA_INVALID", `${where}.command must be a non-empty argv array of strings`, { where }));
  }
  const outputDir = record.outputDir;
  const outputDirOk =
    typeof outputDir === "string" && outputDir.length > 0 && !outputDir.startsWith("/") && !outputDir.includes("\\") && !outputDir.split("/").includes("..");
  if (!outputDirOk) {
    diagnostics.push(diagnostic("REGISTRY_SCHEMA_INVALID", `${where}.outputDir must be a relative POSIX directory`, { where }));
  }
  const outputs = record.requiredOutputs;
  if (!Array.isArray(outputs) || outputs.length === 0) {
    diagnostics.push(diagnostic("REGISTRY_SCHEMA_INVALID", `${where}.requiredOutputs must list the built files`, { where }));
  } else if (outputDirOk) {
    for (const output of outputs) {
      const inside =
        typeof output === "string" && output.startsWith(`${String(outputDir)}/`) && !output.split("/").includes("..") && output.endsWith(".js");
      if (!inside) {
        diagnostics.push(
          diagnostic("REGISTRY_SCHEMA_INVALID", `${where}.requiredOutputs entry is not a built file under ${String(outputDir)}/: ${String(output)}`, {
            where,
            output,
          }),
        );
      }
    }
  }
  if (typeof record.reason !== "string" || record.reason.trim().length === 0) {
    diagnostics.push(diagnostic("REGISTRY_SCHEMA_INVALID", `${where}.reason must state why the preparation exists`, { where }));
  }
  return diagnostics;
}

/**
 * The digest of the *preparation semantics*. It is folded into the command fingerprint, so
 * editing the mode, the argv, the output directory or the required outputs invalidates the
 * ledger with `CENSUS_INPUT_CHANGED` instead of silently classifying a different measurement.
 *
 * @param {{ mode: string, command: readonly string[], outputDir: string, requiredOutputs: readonly string[] } | null | undefined} contract
 * @returns {string | null}
 */
export function censusBuildFingerprint(contract) {
  if (contract === null || contract === undefined) return null;
  const canonical = {
    mode: contract.mode,
    command: [...contract.command],
    outputDir: contract.outputDir,
    requiredOutputs: [...contract.requiredOutputs],
  };
  return createHash("sha256").update(JSON.stringify(canonical), "utf8").digest("hex");
}

/**
 * @param {string} root
 * @param {string} outputDir
 * @returns {string}
 */
function probePath(root, outputDir) {
  return join(root, outputDir, CLEAN_PROBE);
}

/**
 * @param {{ root: string, contract: object }} options
 * @returns {{ ok: true } | { ok: false, diagnostic: object }}
 */
function plantCleanProbe({ root, contract }) {
  const file = probePath(root, String(contract.outputDir));
  try {
    mkdirSync(join(root, String(contract.outputDir)), { recursive: true });
    writeFileSync(file, "the declared clean build must remove this file\n");
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      diagnostic: diagnostic("CENSUS_BUILD_STATE_UNAVAILABLE", "the guard cannot write into the declared build output directory", {
        outputDir: contract.outputDir,
        reason: error instanceof Error ? error.message : String(error),
      }),
    };
  }
}

/**
 * @param {{ root: string, outputs: readonly string[] }} options
 * @returns {string[]} required outputs that are missing or empty
 */
function missingOutputs({ root, outputs }) {
  /** @type {string[]} */
  const missing = [];
  for (const output of outputs) {
    const file = join(root, output);
    if (!existsSync(file)) {
      missing.push(output);
      continue;
    }
    try {
      if (statSync(file).size === 0) missing.push(output);
    } catch {
      missing.push(output);
    }
  }
  return missing;
}

/**
 * The pipeline stage: prepare the measurement tree, or record why nothing may be classified.
 *
 * A replay measures captured knip output, so the tree's build state cannot leak into it; it
 * is recorded as `replayed` rather than pretending a build ran. Live mode is unconditional.
 *
 * @param {{ root: string, registry: { manifest: object | null }, replayDir?: string, env?: NodeJS.ProcessEnv }} options
 * @returns {{ ok: boolean, receipt: object, diagnostics: object[] }}
 */
export function prepareStage({ root, registry, replayDir, env }) {
  if (replayDir !== undefined) {
    return { ok: true, receipt: { mode: null, status: "replayed", prepared: false, replayDir }, diagnostics: [] };
  }
  return prepareCensusBuild({ root, contract: registry.manifest?.censusBuild ?? null, env });
}

/**
 * Run the declared canonical build and prove the resulting state.
 *
 * Unconditional by construction: a prepared tree is rebuilt from scratch every run, so a
 * caller that already had `dist` and a caller that did not converge on the same bytes.
 * There is no "the outputs are already there" shortcut, because that shortcut is exactly
 * the defect this stage closes.
 *
 * @param {{ root: string, contract: object | null | undefined, env?: NodeJS.ProcessEnv }} options
 * @returns {{ ok: boolean, receipt: object, diagnostics: object[] }}
 */
function prepareCensusBuild({ root, contract, env }) {
  const unavailable = (message, details = {}) => ({
    ok: false,
    receipt: {
      mode: contract === null || contract === undefined ? null : String(contract.mode),
      status: "unavailable",
      prepared: false,
      ...(contract === null || contract === undefined
        ? {}
        : { command: [...contract.command], outputDir: contract.outputDir, requiredOutputs: [...contract.requiredOutputs] }),
      ...details,
    },
    diagnostics: [diagnostic("CENSUS_BUILD_STATE_UNAVAILABLE", message, details)],
  });

  if (contract === null || contract === undefined) {
    return unavailable("the ledger declares no canonical census build contract, so the measurement state is unpinned", {
      hint: "manifest.censusBuild declares mode/command/outputDir/requiredOutputs (#100)",
    });
  }
  const invalid = validateCensusBuild(contract);
  if (invalid.length > 0) {
    return { ok: false, receipt: { status: "unavailable", prepared: false }, diagnostics: invalid };
  }

  const planted = plantCleanProbe({ root, contract });
  if (planted.ok === false) {
    return { ok: false, receipt: { status: "unavailable", prepared: false }, diagnostics: [planted.diagnostic] };
  }

  const argv = [...contract.command];
  const result = spawnSync(argv[0], argv.slice(1), { cwd: root, encoding: "utf8", env: env ?? process.env, maxBuffer: 64 * 1024 * 1024 });
  const command = { command: argv, outputDir: contract.outputDir, requiredOutputs: [...contract.requiredOutputs] };
  if (result.error !== undefined) {
    return unavailable("the canonical census build could not be executed", {
      ...command,
      reason: result.error.code ?? result.error.message,
    });
  }
  if (result.status !== 0) {
    return unavailable("the canonical census build failed, so the measurement state is not prepared", {
      ...command,
      exitCode: result.status,
      stderr: (result.stderr ?? "").trim().slice(0, 2000),
    });
  }

  const probe = probePath(root, String(contract.outputDir));
  if (existsSync(probe)) {
    // The probe surviving means the command reused an existing output directory instead of
    // rebuilding it. That is the "whatever the caller had" state, which is what we refuse.
    try {
      rmSync(probe, { force: true });
    } catch {
      /* a leftover probe inside a build artifact is harmless; the refusal is what matters */
    }
    return unavailable("the declared clean build did not remove its output directory, so the state was reused rather than rebuilt", {
      ...command,
      exitCode: result.status,
      hint: "mode=clean-build means the command rebuilds outputDir from scratch (#100)",
    });
  }

  const missing = missingOutputs({ root, outputs: contract.requiredOutputs });
  if (missing.length > 0) {
    return unavailable("the canonical census build finished but the required outputs are missing or empty", {
      ...command,
      exitCode: result.status,
      missing,
    });
  }

  return {
    ok: true,
    receipt: {
      mode: String(contract.mode),
      status: "prepared",
      prepared: true,
      ...command,
      exitCode: result.status,
      cleanProbeRemoved: true,
      missing: [],
    },
    diagnostics: [],
  };
}
