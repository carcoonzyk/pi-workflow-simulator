/**
 * Turning raw knip JSON into logical findings
 * (pi-workflow-simulator#91; mechanism ADR #89 sections 1-2).
 *
 * This module is the schema boundary. Missing governed-kind keys mean "no findings of
 * that kind" (knip omits empty groups in production mode), but a present-but-wrong
 * shape, an unknown kind carrying entries, a duplicate identity or an exit status that
 * contradicts the finding count are all measurement failures - never an empty
 * population and never a silently deduplicated one.
 */
import { createHash } from "node:crypto";

import { diagnostic } from "./errors.mjs";
import {
  GOVERNED_KINDS,
  IGNORED_KINDS,
  PROFILES,
  identityKey,
  isKnownKnipKind,
  normalizeModulePath,
  symbolText,
} from "./identity.mjs";

/**
 * @param {object} entry
 * @param {string} kind
 * @param {string} module
 * @param {string} profile
 * @returns {{ ok: true, finding: object } | { ok: false, diagnostic: object }}
 */
function normalizeEntry(entry, kind, module, profile) {
  if (typeof entry !== "object" || entry === null || typeof entry.name !== "string" || entry.name.length === 0) {
    return {
      ok: false,
      diagnostic: diagnostic("CENSUS_SCHEMA_INVALID", `knip ${profile} reported a ${kind} entry without a name`, {
        profile,
        kind,
        module,
      }),
    };
  }
  const namespaced = kind === "nsExports" || kind === "nsTypes";
  if (namespaced && (typeof entry.namespace !== "string" || entry.namespace.length === 0)) {
    return {
      ok: false,
      diagnostic: diagnostic("CENSUS_SCHEMA_INVALID", `knip ${profile} reported a ${kind} entry without a namespace`, {
        profile,
        kind,
        module,
      }),
    };
  }
  const symbol = symbolText(entry.name, namespaced ? entry.namespace : undefined);
  let identity;
  try {
    identity = identityKey(kind, module, symbol);
  } catch (error) {
    return {
      ok: false,
      diagnostic: diagnostic("CENSUS_SCHEMA_INVALID", `knip ${profile} reported an unusable identity`, {
        profile,
        kind,
        module,
        name: entry.name,
        reason: error instanceof Error ? error.message : String(error),
      }),
    };
  }
  /** @type {{ line?: number, col?: number, pos?: number }} */
  const position = {};
  if (typeof entry.line === "number") position.line = entry.line;
  if (typeof entry.col === "number") position.col = entry.col;
  if (typeof entry.pos === "number") position.pos = entry.pos;
  return {
    ok: true,
    finding: {
      identity,
      kind,
      module,
      symbol,
      ...(namespaced ? { namespace: entry.namespace } : {}),
      profiles: [profile],
      diagnostics: { [profile]: position },
    },
  };
}

/**
 * @param {string} rawText exact bytes knip printed
 * @param {string} profile
 * @returns {{ ok: true, findings: object[], ignoredKinds: Record<string, number>, unusedFiles: string[] } | { ok: false, diagnostic: object }}
 */
export function normalizeReport(rawText, profile) {
  if (!PROFILES.includes(profile)) throw new TypeError(`unknown profile: ${profile}`);
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch (error) {
    return {
      ok: false,
      diagnostic: diagnostic("CENSUS_TOOL_FAILURE", `knip ${profile} stdout is not JSON`, {
        profile,
        reason: error instanceof Error ? error.message : String(error),
        stdoutHead: rawText.slice(0, 400),
      }),
    };
  }
  if (typeof parsed !== "object" || parsed === null || !Array.isArray(parsed.issues)) {
    return {
      ok: false,
      diagnostic: diagnostic("CENSUS_SCHEMA_INVALID", `knip ${profile} report has no 'issues' array`, { profile }),
    };
  }

  /** @type {object[]} */
  const findings = [];
  /** @type {Record<string, number>} */
  const ignoredKinds = {};
  /**
   * Files the profile reports as *unused* (knip's `files` kind, same shape #100 measured).
   * #101: the production-unreached cascade is derived from this list - an export whose only
   * consumers the same profile calls unused is the export-granularity shadow of an ignored
   * finding, not an independent claim. Keeping the list (not just its count) is what makes
   * the derivation checkable.
   *
   * @type {string[]}
   */
  const unusedFiles = [];
  /** @type {Map<string, object>} */
  const seen = new Map();

  for (const issueFile of parsed.issues) {
    if (typeof issueFile !== "object" || issueFile === null || typeof issueFile.file !== "string") {
      return {
        ok: false,
        diagnostic: diagnostic("CENSUS_SCHEMA_INVALID", `knip ${profile} report has an issue entry without a file`, { profile }),
      };
    }
    let module;
    try {
      module = normalizeModulePath(issueFile.file);
    } catch (error) {
      return {
        ok: false,
        diagnostic: diagnostic("CENSUS_SCHEMA_INVALID", `knip ${profile} reported an unusable module path`, {
          profile,
          file: issueFile.file,
          reason: error instanceof Error ? error.message : String(error),
        }),
      };
    }

    for (const key of Object.keys(issueFile)) {
      if (key === "file") continue;
      const entries = issueFile[key];
      if (!isKnownKnipKind(key)) {
        const count = Array.isArray(entries) ? entries.length : 0;
        if (count > 0) {
          return {
            ok: false,
            diagnostic: diagnostic("CENSUS_SCHEMA_INVALID", `knip ${profile} reported an unknown issue kind`, {
              profile,
              kind: key,
              count,
              knownKinds: [...GOVERNED_KINDS, ...IGNORED_KINDS],
            }),
          };
        }
        continue;
      }
      if (entries === undefined) continue;
      if (!Array.isArray(entries)) {
        return {
          ok: false,
          diagnostic: diagnostic("CENSUS_SCHEMA_INVALID", `knip ${profile} issue kind is not an array`, { profile, kind: key }),
        };
      }
      if (IGNORED_KINDS.includes(key)) {
        if (entries.length > 0) ignoredKinds[key] = (ignoredKinds[key] ?? 0) + entries.length;
        // knip names the unused file on the issue whose `file` it is; a `files` entry with
        // another name is a different (also ignored) fact and must not be mistaken for it.
        if (key === "files") {
          for (const entry of entries) {
            if (typeof entry === "object" && entry !== null && entry.name === issueFile.file) unusedFiles.push(module);
          }
        }
        continue;
      }
      for (const entry of entries) {
        const normalised = normalizeEntry(entry, key, module, profile);
        if (normalised.ok === false) return normalised;
        const previous = seen.get(normalised.finding.identity);
        if (previous !== undefined) {
          return {
            ok: false,
            diagnostic: diagnostic("CENSUS_DUPLICATE_IDENTITY", `knip ${profile} reported the same identity twice`, {
              profile,
              identity: normalised.finding.identity,
              first: previous.diagnostics[profile],
              second: normalised.finding.diagnostics[profile],
            }),
          };
        }
        seen.set(normalised.finding.identity, normalised.finding);
        findings.push(normalised.finding);
      }
    }
  }

  findings.sort((left, right) => (left.identity === right.identity ? 0 : left.identity < right.identity ? -1 : 1));
  return { ok: true, findings, ignoredKinds, unusedFiles: [...new Set(unusedFiles)].sort() };
}

/**
 * Merge per-profile finding lists into one logical finding per identity, carrying the
 * profile set. Profile sets, not counts, are what the ratchet compares (#88 D5).
 *
 * @param {ReadonlyArray<{ profile: string, findings: readonly object[] }>} perProfile
 * @returns {object[]}
 */
export function mergeProfiles(perProfile) {
  /** @type {Map<string, object>} */
  const merged = new Map();
  for (const { profile, findings } of perProfile) {
    for (const finding of findings) {
      const existing = merged.get(finding.identity);
      if (existing === undefined) {
        merged.set(finding.identity, { ...finding, profiles: [profile], diagnostics: { ...finding.diagnostics } });
        continue;
      }
      if (!existing.profiles.includes(profile)) existing.profiles.push(profile);
      Object.assign(existing.diagnostics, finding.diagnostics);
    }
  }
  const ordered = [...merged.values()].sort((left, right) =>
    left.identity === right.identity ? 0 : left.identity < right.identity ? -1 : 1,
  );
  for (const finding of ordered) finding.profiles.sort();
  return ordered;
}

/**
 * The population digest: a hash of the sorted identity list.
 *
 * Raw knip stdout is **order-unstable** (measured: two consecutive live runs of the same
 * command over the same tree differ in byte order while reporting the same findings), so
 * the raw digest is provenance only. Reproducibility is defined on the sorted population,
 * which is what #89 means by "排序后比较".
 *
 * @param {readonly { identity: string }[]} findings
 * @returns {string}
 */
export function populationDigest(findings) {
  const identities = findings.map((finding) => finding.identity).sort();
  return createHash("sha256").update(JSON.stringify(identities), "utf8").digest("hex");
}

/**
 * A tool that exits 0 while reporting findings has been told to lie (for example
 * `--no-exit-code`), and a tool that exits 1 with no governed finding is not reporting
 * what its status claims. Both are measurement failures, not clean runs.
 *
 * @param {string} profile
 * @param {number | null} exitCode
 * @param {number} findingCount
 * @param {string} source
 * @returns {object | undefined}
 */
export function checkExitCoherence(profile, exitCode, findingCount, source) {
  if (source === "replay" || exitCode === null) return undefined;
  if (exitCode !== 0 && exitCode !== 1) {
    return diagnostic("CENSUS_TOOL_FAILURE", `knip ${profile} exited with status ${exitCode}`, { profile, exitCode });
  }
  if (findingCount > 0 && exitCode === 0) {
    return diagnostic("CENSUS_TOOL_FAILURE", `knip ${profile} reported ${findingCount} finding(s) but exited 0`, {
      profile,
      exitCode,
      findingCount,
      hint: "a status-swallowing flag such as --no-exit-code must not be used for the census",
    });
  }
  if (findingCount === 0 && exitCode === 1) {
    return diagnostic("CENSUS_TOOL_FAILURE", `knip ${profile} exited 1 while reporting no governed finding`, {
      profile,
      exitCode,
      findingCount,
    });
  }
  return undefined;
}
