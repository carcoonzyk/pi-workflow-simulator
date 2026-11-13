/**
 * Census: run the local knip JSON reporter for both scan profiles
 * (pi-workflow-simulator#91; mechanism ADR #89 section 1).
 *
 * Two rules shape this module:
 *
 * 1. **Both profiles always run.** #89: "default 与 production 每次完整运行并汇总".
 *    The loop below never returns early, never breaks and never consults the other
 *    profile's result, so a failing default profile cannot hide a production one.
 * 2. **A measurement we cannot trust is an error, never zero findings.** A missing
 *    binary, unparseable stdout, a schema mismatch or a duplicate identity comes back
 *    as a CENSUS_* diagnostic instead of an empty population.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

import { censusBuildFingerprint } from "./build-state.mjs";
import { diagnostic } from "./errors.mjs";
import { GOVERNED_KINDS, PROFILES } from "./identity.mjs";
import { checkExitCoherence, mergeProfiles, normalizeReport, populationDigest } from "./census-report.mjs";

/** The issue set is explicit and complete (#88 D2); the `--exports` shortcut is not equivalent. */
const INCLUDE_LIST = GOVERNED_KINDS.join(",");

/**
 * The exact argv for one profile. Order is part of the fingerprint: a reordering that
 * changes knip's semantics must invalidate the ledger rather than pass silently.
 *
 * @param {string} profile
 * @returns {string[]}
 */
function censusArgs(profile) {
  if (!PROFILES.includes(profile)) throw new TypeError(`unknown profile: ${profile}`);
  if (profile === "production") {
    return ["--include", INCLUDE_LIST, "--production", "--reporter", "json", "--no-progress"];
  }
  return ["--include", INCLUDE_LIST, "--reporter", "json", "--no-progress"];
}

/**
 * Fingerprint the *profile semantics*: which kinds are governed and which argv each
 * profile runs. A ledger that stored the old semantics must not keep classifying
 * findings produced by new semantics (#89 section 5).
 *
 * @param {readonly string[]} [issueKinds]
 * @param {readonly string[]} [profiles]
 * @param {object | null} [censusBuild] the manifest's preparation contract (#100)
 */
export function deriveCommandFingerprint(issueKinds = GOVERNED_KINDS, profiles = PROFILES, censusBuild = null) {
  const canonical = {
    issueKinds: [...issueKinds],
    commands: Object.fromEntries([...profiles].sort().map((profile) => [profile, censusArgs(profile)])),
    // #100: the preparation contract is part of the measurement semantics. Changing the
    // build mode, argv, output directory or required outputs must invalidate the ledger,
    // otherwise the old classification would silently describe a differently prepared tree.
    censusBuild: censusBuildFingerprint(censusBuild),
  };
  return sha256(JSON.stringify(canonical));
}

/**
 * @param {string} text
 * @returns {string}
 */
function sha256(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/**
 * Ask the local tool for its own version, in a process separate from the census, so a
 * version mismatch is reported as a mismatch rather than as an unparseable report.
 *
 * @param {{ root: string, knipBin: string }} options
 * @returns {{ ok: true, version: string } | { ok: false, diagnostic: object }}
 */
export function detectKnipVersion({ root, knipBin }) {
  const result = spawnSync(knipBin, ["--version"], { cwd: root, encoding: "utf8", env: process.env });
  if (result.error !== undefined) {
    return {
      ok: false,
      diagnostic: diagnostic("CENSUS_TOOL_FAILURE", `cannot execute knip at ${knipBin} to read its version`, {
        knipBin,
        reason: result.error.code ?? result.error.message,
      }),
    };
  }
  const text = (result.stdout ?? "").trim();
  const match = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/u.exec(text);
  if (result.status !== 0 || match === null) {
    return {
      ok: false,
      diagnostic: diagnostic("CENSUS_TOOL_FAILURE", `knip --version did not print a version (status ${String(result.status)})`, {
        knipBin,
        stdout: text.slice(0, 200),
        stderr: (result.stderr ?? "").trim().slice(0, 200),
      }),
    };
  }
  return { ok: true, version: match[0] };
}

/**
 * Run (or replay) both profiles. Never short-circuits: every profile is measured and
 * every failure is accumulated.
 *
 * @param {{ root: string, knipBin: string, replayDir?: string }} options
 * @returns {{ findings: object[], profiles: Record<string, object>, diagnostics: object[] }}
 */
export function collectCensus({ root, knipBin, replayDir }) {
  /** @type {object[]} */
  const diagnostics = [];
  /** @type {Record<string, object>} */
  const profiles = {};
  /** @type {{ profile: string, findings: object[] }[]} */
  const perProfile = [];

  for (const profile of PROFILES) {
    const measured =
      replayDir === undefined
        ? measureLiveProfile({ root, knipBin, profile })
        : readReplayProfile({ replayDir, profile });
    if (measured.ok === false) {
      diagnostics.push(measured.diagnostic);
      profiles[profile] = { profile, status: "failed", exitCode: measured.exitCode ?? null, findings: null, rawSha256: null, findingsSha256: null };
      continue;
    }
    const normalised = normalizeReport(measured.raw, profile);
    if (normalised.ok === false) {
      diagnostics.push(normalised.diagnostic);
      profiles[profile] = {
        profile,
        status: "unparsed",
        source: measured.source,
        exitCode: measured.exitCode,
        findings: null,
        rawSha256: sha256(measured.raw),
        findingsSha256: null,
        stderrExcerpt: measured.stderrExcerpt,
      };
      continue;
    }
    const coherence = checkExitCoherence(profile, measured.exitCode, normalised.findings.length, measured.source);
    if (coherence !== undefined) diagnostics.push(coherence);
    profiles[profile] = {
      profile,
      status: "measured",
      source: measured.source,
      // The argv is evidence, not decoration: the report must let a reader see that both
      // profiles were really asked for the governed kinds (#88 D2, #89 section 1).
      argv: censusArgs(profile),
      exitCode: measured.exitCode,
      findings: normalised.findings.length,
      ignoredKinds: normalised.ignoredKinds,
      // #101: the production cascade is derived from the profile's own unused-file verdict,
      // so the list travels with the measurement instead of being re-derived from a file walk.
      unusedFiles: normalised.unusedFiles,
      rawSha256: sha256(measured.raw),
      findingsSha256: populationDigest(normalised.findings),
      stderrExcerpt: measured.stderrExcerpt,
    };
    perProfile.push({ profile, findings: normalised.findings });
  }

  return { findings: mergeProfiles(perProfile), profiles, diagnostics };
}

/**
 * @param {{ root: string, knipBin: string, profile: string }} options
 * @returns {{ ok: true, raw: string, exitCode: number | null, source: string, stderrExcerpt: string } | { ok: false, diagnostic: object, exitCode?: number }}
 */
function measureLiveProfile({ root, knipBin, profile }) {
  const args = censusArgs(profile);
  const result = spawnSync(knipBin, args, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    env: process.env,
  });
  if (result.error !== undefined) {
    return {
      ok: false,
      diagnostic: diagnostic("CENSUS_TOOL_FAILURE", `cannot execute ${knipBin}`, {
        profile,
        knipBin,
        args,
        reason: result.error.code ?? result.error.message,
      }),
    };
  }
  return {
    ok: true,
    raw: result.stdout ?? "",
    exitCode: result.status ?? null,
    source: "live",
    stderrExcerpt: (result.stderr ?? "").trim().slice(0, 2000),
  };
}

/**
 * Local recomputation seam (#89: raw knip output is generated evidence, kept for
 * replay). Both files are required; a missing one is a tool failure, not silence.
 *
 * @param {{ replayDir: string, profile: string }} options
 */
function readReplayProfile({ replayDir, profile }) {
  const file = join(replayDir, `${profile}.json`);
  if (!existsSync(file)) {
    return {
      ok: false,
      diagnostic: diagnostic("CENSUS_TOOL_FAILURE", `replay report is missing: ${file}`, { profile, replayDir, file }),
    };
  }
  try {
    return { ok: true, raw: readFileSync(file, "utf8"), exitCode: null, source: "replay", stderrExcerpt: "" };
  } catch (error) {
    return {
      ok: false,
      diagnostic: diagnostic("CENSUS_TOOL_FAILURE", `replay report is unreadable: ${file}`, {
        profile,
        file,
        reason: error instanceof Error ? error.message : String(error),
      }),
    };
  }
}
