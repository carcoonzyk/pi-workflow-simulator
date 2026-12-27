/**
 * Ledger authoring for the export-surface guard tests (pi-workflow-simulator#91).
 *
 * These writers produce a ledger that is **valid unless the spec says otherwise**: every
 * field is written verbatim, so a test can bind a digest the tree does not have, declare
 * a shard that does not exist, or author an incomplete exception. A writer that defended
 * itself would make the registry teeth untestable.
 *
 * Placement note: same file-domain reason as `harness.ts` - the lane may only add files
 * under `test/fixtures/export-surface/`, so the shared test modules live here.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { PROFILES, readText, sha256 } from "./harness.ts";
import { pinAnchor } from "./git-anchor.ts";

/** The governed set, duplicated so the ledger can be authored independently of the guard. */
const ISSUE_KINDS = ["exports", "types", "nsExports", "nsTypes"] as const;

/**
 * The canonical preparation contract every fixture ledger declares (#100).
 *
 * `build.mjs` is written by {@link writeProject}: it removes `dist` and rebuilds the two
 * published targets, which is exactly what the production contract (`npm run build`) does.
 * A fixture that wants to test an unprepared or a failing build patches this object.
 */
export function censusBuild(event: Readonly<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    mode: "clean-build",
    command: [process.execPath, "build.mjs"],
    outputDir: "dist",
    requiredOutputs: ["dist/index.js", "dist/contracts/index.js"],
    reason: "fixture: knip resolves the published targets only when the compiled files exist, so the tree is prepared before either profile runs (#100)",
    ...event,
  };
}

/**
 * The command fingerprint mirrors `scripts/export-surface/census.mjs`
 * (`deriveCommandFingerprint`). If that digest ever changes, every happy-path test here
 * fails loudly rather than silently accepting a stale ledger.
 */
export function commandFingerprint(contract: Record<string, unknown> = censusBuild()): string {
  const commands = Object.fromEntries(
    [...PROFILES].sort().map((profile) => [
      profile,
      profile === "production"
        ? ["--include", ISSUE_KINDS.join(","), "--production", "--reporter", "json", "--no-progress"]
        : ["--include", ISSUE_KINDS.join(","), "--reporter", "json", "--no-progress"],
    ]),
  );
  // The preparation contract is part of the measurement semantics (#100), so the fixture's
  // independent replica has to fold the same canonical digest in.
  const build = {
    mode: contract.mode,
    command: [...(contract.command as readonly string[])],
    outputDir: contract.outputDir,
    requiredOutputs: [...(contract.requiredOutputs as readonly string[])],
  };
  return sha256(JSON.stringify({ issueKinds: [...ISSUE_KINDS], commands, censusBuild: sha256(JSON.stringify(build)) }));
}

export interface RegistrySpec {
  readonly registryDir?: string;
  readonly knipVersion?: string;
  readonly commandFingerprint?: string;
  readonly inputFiles?: readonly string[];
  /** Overrides so a test can bind a digest the tree does not have. */
  readonly inputDigests?: Readonly<Record<string, string>>;
  readonly shards?: readonly string[];
  /** Shard path -> raw records (written verbatim, so malformed ledgers stay possible). */
  readonly shardLines?: Readonly<Record<string, readonly unknown[]>>;
  readonly contractEntries?: readonly unknown[];
  readonly exceptionEntries?: readonly unknown[];
  readonly reanchorLines?: readonly unknown[];
  readonly vendorParity?: readonly unknown[];
  readonly manifestPatch?: Readonly<Record<string, unknown>>;
  /** File names under the registry directory to leave out. */
  readonly omitFiles?: readonly string[];
  /**
   * Commit the authored ledger and point `origin/main` at it. On by default: the guard's
   * default anchor is a commit, so a bare directory would be an *unavailable* anchor rather
   * than a frozen base (#97). Tests that build the base themselves pass `false`.
   */
  readonly anchor?: boolean;
}

/** Write a ledger that is valid unless the spec says otherwise. */
export function writeRegistry(root: string, spec: RegistrySpec = {}): string {
  const registryDir = join(root, spec.registryDir ?? "config/export-surface");
  const shards = spec.shards ?? ["baseline/01-core.jsonl"];
  const shardLines = spec.shardLines ?? { "baseline/01-core.jsonl": [] };
  const inputFiles = spec.inputFiles ?? ["package.json", "knip.json", "tsconfig.build.json"];
  const inputs: Record<string, string> = { ...spec.inputDigests };
  for (const file of inputFiles) {
    if (inputs[file] !== undefined) continue;
    inputs[file] = sha256(readText(join(root, file)));
  }
  const omit = spec.omitFiles ?? [];
  const build = (spec.manifestPatch?.censusBuild as Record<string, unknown> | undefined) ?? censusBuild();
  const manifest = {
    schemaVersion: 1,
    knipVersion: spec.knipVersion ?? "6.44.2",
    issueKinds: [...ISSUE_KINDS],
    profiles: [...PROFILES],
    commandFingerprint: spec.commandFingerprint ?? commandFingerprint(build),
    censusBuild: build,
    inputs,
    baselineShards: [...shards],
    ...(spec.vendorParity === undefined ? {} : { vendorParity: spec.vendorParity }),
    ...spec.manifestPatch,
  };
  mkdirSync(registryDir, { recursive: true });
  if (!omit.includes("manifest.json")) {
    writeFileSync(join(registryDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  }
  if (!omit.includes("public-contract.json")) {
    writeFileSync(join(registryDir, "public-contract.json"), `${JSON.stringify({ schemaVersion: 1, entries: spec.contractEntries ?? [] }, null, 2)}\n`);
  }
  if (!omit.includes("exceptions.json")) {
    writeFileSync(join(registryDir, "exceptions.json"), `${JSON.stringify({ schemaVersion: 1, entries: spec.exceptionEntries ?? [] }, null, 2)}\n`);
  }
  if (!omit.includes("reanchors.jsonl")) {
    const lines = spec.reanchorLines ?? [];
    writeFileSync(join(registryDir, "reanchors.jsonl"), lines.map((line) => JSON.stringify(line)).join("\n") + (lines.length > 0 ? "\n" : ""));
  }
  const written = new Set(shards);
  for (const [shard, lines] of Object.entries(shardLines)) {
    if (omit.includes(shard)) continue;
    const content = lines.map((line) => JSON.stringify(line)).join("\n");
    mkdirSync(dirname(join(registryDir, shard)), { recursive: true });
    writeFileSync(join(registryDir, shard), lines.length > 0 ? `${content}\n` : "");
    written.add(shard);
  }
  for (const shard of shards) {
    if (written.has(shard) || omit.includes(shard)) continue;
    mkdirSync(dirname(join(registryDir, shard)), { recursive: true });
    writeFileSync(join(registryDir, shard), "");
  }
  if (spec.anchor !== false) pinAnchor(root);
  return registryDir;
}

/**
 * The manifest's freeze signature, recomputed from the lines a test authored. Independent
 * of the guard's implementation on purpose: a test that re-signs a grown ledger must be
 * able to state the signature it expects, not ask the guard what it computed.
 */
export function populationOf(records: readonly Readonly<Record<string, unknown>>[]): { count: number; digest: string } {
  const lines = records
    .map((record) => {
      const profiles = [...((record.profiles as readonly string[] | undefined) ?? [])].sort().join("+");
      return `${String(record.identity)}|${String(record.classification)}|${profiles}|${String(record.owner)}`;
    })
    .sort();
  return { count: lines.length, digest: sha256(lines.join("\n")) };
}

/** A baseline line that is valid unless the test overrides a field. */
export function baselineLine(identity: string, overrides: Readonly<Record<string, unknown>> = {}): Record<string, unknown> {
  return { identity, classification: "actionable", owner: "project-owner", reason: "historical debt", profiles: [...PROFILES], ...overrides };
}

/**
 * A contract entry that is valid unless the test overrides a field (#102). `profiles` is part
 * of the record because the legal categories are profile-checked: the default covers both scan
 * profiles, so a test that wants a profile refusal has to *narrow* it explicitly.
 */
export function contractEntry(identity: string, overrides: Readonly<Record<string, unknown>> = {}): Record<string, unknown> {
  return { identity, evidence: ["package.json#exports"], reviewTrigger: "contract version bump", profiles: [...PROFILES], ...overrides };
}

/**
 * A complete exception, including the structured runtime evidence #99 made mandatory.
 * The default probe reaches the fixture's own `src/probe.ts` through the same string
 * dynamic import its `package.json` script uses, so the authored ledger is consistent with
 * the tree unless the test deliberately breaks one of the two.
 */
export function runtimeProbe(overrides: Readonly<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    argv: [
      "node",
      "--input-type=module",
      "-e",
      "const m = await import('./src/probe.ts'); if (typeof m.probeExport !== 'function') process.exit(3);",
      "--",
    ],
    expectExit: 0,
    timeout: 10_000,
    consumers: ["package.json#scripts.probe"],
    ...overrides,
  };
}

export function exceptionEntry(identity: string, overrides: Readonly<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    identity,
    owner: "project-owner",
    reason: "dynamic entry",
    evidence: ["docs/incidents/example.md"],
    reviewTrigger: "entry changes",
    profiles: [...PROFILES],
    runtimeProbe: runtimeProbe(),
    ...overrides,
  };
}

export function reanchorLine(from: string, to: string, overrides: Readonly<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    from,
    to,
    owner: "project-owner",
    reason: "module renamed",
    evidence: ["commit message"],
    fromCommit: "aaaaaaa",
    toCommit: "bbbbbbb",
    ...overrides,
  };
}
