import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Vendor manifest: the single source of truth for what was copied from
 * pi-subagents v0.82.0 / d85cc77024c745df19a84ed5b676ae2327331091, which
 * regions were transformed, and what each vendored byte now hashes to.
 *
 * Every upstream file gets exactly one JSON entry in `src/vendor/manifest/`.
 * The entries are reconciled in both directions against the vendored tree:
 * an unregistered vendored file and an entry without a file are both failures
 * (docs/vendor-manifest.md, ADR-001).
 */
const VENDOR_MANIFEST_DIR = "src/vendor/manifest";
const VENDOR_TREE_DIR = "src/vendor/pi-subagents";
const VENDOR_TREE_PREFIX = `${VENDOR_TREE_DIR}/`;

const SHA256_HEX = /^[0-9a-f]{64}$/;
const ENTRY_FIELDS = ["role", "upstreamPath", "upstreamSha256", "vendoredPath", "transformedRegion", "vendoredSha256"] as const;

/**
 * Source identity of the whole vendored tree (design #7 sections 1 and 3).
 *
 * The per-file entries this module loads record *bytes* - upstream path and
 * digest - and carry no version or commit field, so the baseline those bytes
 * were copied from has exactly one home in code: this record. A simulated run
 * copies it into `PreflightResult.compatibilitySource` after comparing it with
 * the caller's claim, so a report can never name a baseline the vendored tree
 * was not copied from (pi-workflow-simulator#14).
 *
 * `commit` is the full 40-character id, never an abbreviation. Contact with the
 * read-only upstream checkout is a test-side concern (`test/vendor/upstream.ts`
 * reads `.git` without spawning git); production code never touches a sibling
 * checkout (ADR-001, alternative "deep import from the local pi-subagents
 * checkout").
 */
export const VENDOR_SOURCE_IDENTITY = {
  project: "pi-subagents",
  version: "0.82.0",
  commit: "d85cc77024c745df19a84ed5b676ae2327331091",
  license: "MIT",
  copyright: "Copyright (c) 2026 Nico Bailon",
} as const;

/**
 * Where a file under the vendored tree came from.
 *
 * - `vendored`: copied (or sliced) out of an upstream file. It must name the
 *   upstream path and the upstream digest, so provenance is falsifiable.
 * - `authored`: glue that has no upstream counterpart (currently only the
 *   compatibility barrel `src/vendor/pi-subagents/index.ts`). It may not claim
 *   upstream bytes at all: an "authored" entry carrying an upstream digest would
 *   be a provenance claim nothing can verify.
 *
 * The discriminator lives in the manifest rather than in a code allowlist so the
 * census stays data-driven: adding a shell file is a manifest change a reviewer
 * sees, not a hidden exception in the gate.
 */
type VendorEntryRole = "vendored" | "authored";

export interface VendorManifestEntry {
  /** Defaults to `vendored` when the JSON omits it. */
  readonly role: VendorEntryRole;
  /** Path relative to the upstream pi-subagents repository root; authored entries omit it. */
  readonly upstreamPath?: string;
  /** SHA-256 of the untouched upstream bytes; authored entries omit it. */
  readonly upstreamSha256?: string;
  /** Repository-relative POSIX path; must live under the vendored tree. */
  readonly vendoredPath: string;
  /** The permitted transformation, in the canonical grammar documented in docs/vendor-manifest.md. */
  readonly transformedRegion: string;
  /** SHA-256 of the vendored bytes as committed. */
  readonly vendoredSha256: string;
}

export interface VendoredFile {
  readonly path: string;
  readonly sha256: string;
}

/**
 * Repository root derived from this module location (`src/vendor/manifest.ts`).
 *
 * Module-internal since pi-workflow-simulator#95: the loaders below default to it, and
 * a test that needs the root derives it from its own location (`test/vendor/root.ts`)
 * rather than importing the product's path arithmetic.
 */
function vendorRoot(startDir: string = dirname(fileURLToPath(import.meta.url))): string {
  return resolve(startDir, "..", "..");
}

export function sha256Bytes(bytes: Uint8Array | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * Throwing parse of one manifest entry; the message names file and field.
 *
 * Module-internal since pi-workflow-simulator#95: `loadVendorManifest` is the only
 * reader, and a test that wants a parse refusal writes the malformed entry to disk and
 * asks the loader - the same call the gate makes - instead of calling the parser.
 */
function parseVendorManifestEntry(value: unknown, origin: string): VendorManifestEntry {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`vendor manifest ${origin}: entry must be a JSON object`);
  }
  const record: Record<string, unknown> = {};
  for (const [key, fieldValue] of Object.entries(value)) record[key] = fieldValue;
  const readField = (field: string): string => {
    const raw = record[field];
    if (typeof raw !== "string" || raw.trim().length === 0) {
      throw new Error(`vendor manifest ${origin}: field "${field}" must be a non-empty string`);
    }
    return raw;
  };
  const roleRaw = record["role"];
  const role: VendorEntryRole = roleRaw === undefined ? "vendored" : roleRaw === "vendored" || roleRaw === "authored" ? roleRaw : (() => {
    throw new Error(`vendor manifest ${origin}: field "role" must be "vendored" or "authored"`);
  })();
  const vendoredPath = readField("vendoredPath");
  const transformedRegion = readField("transformedRegion");
  const vendoredSha256 = readField("vendoredSha256");
  if (role === "authored") {
    if (record["upstreamPath"] !== undefined || record["upstreamSha256"] !== undefined) {
      throw new Error(`vendor manifest ${origin}: an authored entry must not claim upstream bytes (drop upstreamPath/upstreamSha256)`);
    }
    if (!SHA256_HEX.test(vendoredSha256)) {
      throw new Error(`vendor manifest ${origin}: vendoredSha256 must be a lowercase sha256 hex digest`);
    }
    return authoredVendorEntry({ role, vendoredPath, transformedRegion, vendoredSha256 }, origin);
  }
  const upstreamPath = readField("upstreamPath");
  const upstreamSha256 = readField("upstreamSha256");
  if (!SHA256_HEX.test(upstreamSha256)) {
    throw new Error(`vendor manifest ${origin}: upstreamSha256 must be a lowercase sha256 hex digest`);
  }
  if (!SHA256_HEX.test(vendoredSha256)) {
    throw new Error(`vendor manifest ${origin}: vendoredSha256 must be a lowercase sha256 hex digest`);
  }
  assertVendoredPath(vendoredPath, origin);
  return { role: "vendored", upstreamPath, upstreamSha256, vendoredPath, transformedRegion, vendoredSha256 };
}

/** One path rule for both roles: an entry can never claim an authored file. */
function assertVendoredPath(vendoredPath: string, origin: string): void {
  if (!vendoredPath.startsWith(VENDOR_TREE_PREFIX)) {
    throw new Error(`vendor manifest ${origin}: vendoredPath must live under ${VENDOR_TREE_PREFIX} (got "${vendoredPath}")`);
  }
  if (vendoredPath.includes("\\") || vendoredPath.includes("..")) {
    throw new Error(`vendor manifest ${origin}: vendoredPath must be a normalized POSIX path`);
  }
}

function authoredVendorEntry(entry: Omit<VendorManifestEntry, "upstreamPath" | "upstreamSha256">, origin: string): VendorManifestEntry {
  assertVendoredPath(entry.vendoredPath, origin);
  return entry;
}

/** Reads every `src/vendor/manifest/*.json` entry; throws on the first malformed file. */
export function loadVendorManifest(root: string = vendorRoot()): VendorManifestEntry[] {
  const dir = join(root, VENDOR_MANIFEST_DIR);
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    throw new Error(`vendor manifest directory is missing: ${VENDOR_MANIFEST_DIR}`);
  }
  return names
    .filter((name) => name.endsWith(".json"))
    .sort()
    .map((name) => {
      const origin = `${VENDOR_MANIFEST_DIR}/${name}`;
      return parseVendorManifestEntry(JSON.parse(readFileSync(join(dir, name), "utf8")), origin);
    });
}

/** Total census of the vendored tree: every file, no filtering, no early exit. */
export function listVendoredFiles(root: string = vendorRoot()): VendoredFile[] {
  const tree = join(root, VENDOR_TREE_DIR);
  const found: VendoredFile[] = [];
  const walk = (dir: string): void => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const absolute = join(dir, entry.name);
      if (entry.isDirectory()) walk(absolute);
      else if (entry.isFile()) {
        found.push({ path: relative(root, absolute).split("\\").join("/"), sha256: sha256Bytes(readFileSync(absolute)) });
      }
    }
  };
  walk(tree);
  return found.sort((left, right) => left.path.localeCompare(right.path));
}

/**
 * Pure two-way reconciliation. Returns human-readable problems; empty means the
 * manifest and the vendored tree describe exactly the same bytes.
 */
export function auditVendorManifest(entries: readonly VendorManifestEntry[], files: readonly VendoredFile[]): string[] {
  const problems: string[] = [];
  const byPath = new Map<string, VendorManifestEntry>();
  for (const entry of entries) {
    const existing = byPath.get(entry.vendoredPath);
    if (existing) {
      problems.push(`duplicate manifest entry for ${entry.vendoredPath}`);
      continue;
    }
    byPath.set(entry.vendoredPath, entry);
  }
  const filePaths = new Set<string>();
  for (const file of files) {
    filePaths.add(file.path);
    const entry = byPath.get(file.path);
    if (!entry) {
      problems.push(`vendored file has no manifest entry: ${file.path}`);
      continue;
    }
    if (entry.vendoredSha256 !== file.sha256) {
      problems.push(`vendored digest mismatch for ${file.path}: manifest ${entry.vendoredSha256}, actual ${file.sha256}`);
    }
  }
  for (const entry of entries) {
    if (!filePaths.has(entry.vendoredPath)) {
      problems.push(`manifest entry points at a missing vendored file: ${entry.vendoredPath}`);
    }
  }
  return problems;
}
