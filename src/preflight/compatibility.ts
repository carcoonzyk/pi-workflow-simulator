/**
 * Compatibility-source locking (lane A3, pi-workflow-simulator#14).
 *
 * Design #7 sections 1 and 3 require every run to record the exact upstream
 * baseline its validator and kernel were copied from, and to refuse to start when
 * that identity is not the vendored one. `VENDOR_SOURCE_IDENTITY` is the one fact
 * source; this module is its only projection into `PreflightResult`.
 *
 * The lock has two independent dimensions, because a source claim can rot in two
 * ways and neither check can see the other's failure:
 *
 * 1. **the claim** (`compatibilitySource` argument) must equal the pinned
 *    baseline field for field - otherwise the caller is asking to label its report
 *    with a baseline this repository never vendored;
 * 2. **the bytes** must still be the recorded bytes - the vendored manifest and
 *    the vendored tree are reconciled in both directions, so a hand-edited kernel
 *    or an unregistered file fails the preflight instead of being simulated under
 *    a provenance claim it no longer satisfies.
 *
 * Why the version/commit live in `src/vendor/manifest.ts` and not in the per-file
 * JSON entries: an entry describes one copied file (upstream path + digests) and
 * the manifest grammar has no version field. Storing the identity in the entry
 * schema would let two files disagree about the baseline; one record for the tree
 * cannot.
 */
import type { CompatibilitySource } from "../contracts/preflight.ts";
import {
  VENDOR_SOURCE_IDENTITY,
  auditVendorManifest,
  listVendoredFiles,
  loadVendorManifest,
  type VendorManifestEntry,
  type VendoredFile,
} from "../vendor/manifest.ts";

/** The only baseline a simulated run may claim it was validated against. */
export const COMPATIBILITY_SOURCE: CompatibilitySource = {
  project: VENDOR_SOURCE_IDENTITY.project,
  version: VENDOR_SOURCE_IDENTITY.version,
  commit: VENDOR_SOURCE_IDENTITY.commit,
  license: VENDOR_SOURCE_IDENTITY.license,
};

const SOURCE_FIELDS = ["project", "version", "commit", "license"] as const;

export interface CompatibilityLockOptions {
  /** The caller's claim; it must equal the pinned baseline field for field. */
  readonly candidate: CompatibilitySource;
  /** Vendored manifest entries; defaults to the committed manifest. */
  readonly manifest?: readonly VendorManifestEntry[];
  /** Vendored tree census; defaults to crawling the committed tree. */
  readonly files?: readonly VendoredFile[];
}

export interface CompatibilityLock {
  readonly ok: boolean;
  readonly problems: readonly string[];
}

/** A claim is the only thing that can be compared before bytes are read. */
function claimProblems(candidate: CompatibilitySource): string[] {
  const problems: string[] = [];
  for (const field of SOURCE_FIELDS) {
    const claimed = candidate[field];
    const pinned = COMPATIBILITY_SOURCE[field];
    if (claimed !== pinned) {
      problems.push(`compatibilitySource.${field}: the run claims "${String(claimed)}" but the vendored baseline is "${String(pinned)}"`);
    }
  }
  return problems;
}

/** Upstream paths are repository-relative; anything else is not a pi-subagents path. */
function upstreamPathProblems(entry: VendorManifestEntry): string[] {
  const path = entry.upstreamPath;
  if (path === undefined) {
    return [`vendored manifest entry for ${entry.vendoredPath}: a "vendored" entry must name the upstream path it was copied from`];
  }
  if (path.startsWith("/") || path.includes("..") || path.includes("\\")) {
    return [`vendored manifest entry for ${entry.vendoredPath}: upstreamPath "${path}" is not a repository-relative POSIX path`];
  }
  return [];
}

type VendoredCensus =
  | { readonly ok: true; readonly manifest: readonly VendorManifestEntry[]; readonly files: readonly VendoredFile[] }
  | { readonly ok: false; readonly problems: readonly string[] };

/** Reads the committed manifest/tree; a failure to read them is itself a lock failure. */
function loadVendoredCensus(options: CompatibilityLockOptions): VendoredCensus {
  try {
    return {
      ok: true,
      manifest: options.manifest ?? loadVendorManifest(),
      files: options.files ?? listVendoredFiles(),
    };
  } catch (error) {
    return { ok: false, problems: [`vendored manifest could not be read: ${error instanceof Error ? error.message : String(error)}`] };
  }
}

export function lockCompatibilitySource(options: CompatibilityLockOptions): CompatibilityLock {
  const problems = claimProblems(options.candidate);
  const census = loadVendoredCensus(options);
  if (!census.ok) return { ok: false, problems: [...problems, ...census.problems] };

  const { manifest, files } = census;
  problems.push(...auditVendorManifest(manifest, files).map((problem) => `vendored manifest: ${problem}`));

  const upstream = manifest.filter((entry) => entry.role === "vendored");
  if (upstream.length === 0) {
    problems.push("vendored manifest names no upstream file: the source claim has no bytes behind it");
  }
  for (const entry of upstream) problems.push(...upstreamPathProblems(entry));

  return { ok: problems.length === 0, problems };
}
