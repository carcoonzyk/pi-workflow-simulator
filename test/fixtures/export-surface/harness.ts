/**
 * Test harness for the export-surface guard (pi-workflow-simulator#91).
 *
 * Every tooth drives the **public entry** (`scripts/check-export-surface.mjs`) as a real
 * child process and reads the machine report it wrote. That is deliberate: the ticket
 * asks for production-shape control, and asserting on a helper's return value would
 * prove nothing about the command a gate actually runs.
 *
 * Placement note: the ticket's file domain for this lane is
 * `test/guards/export-surface-*.test.ts` plus `test/fixtures/export-surface/`, so a
 * shared harness cannot live next to the tests as a plain `.ts` module. It lives here,
 * inside the permitted fixture directory, and is imported by the guard tests.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
export const ENTRY = join(REPO_ROOT, "scripts", "check-export-surface.mjs");
export const FIXTURES = join(REPO_ROOT, "test", "fixtures", "export-surface");

/** The local knip the repository actually pins (never `npx`). */
export const KNIP_BIN = join(REPO_ROOT, "node_modules", ".bin", "knip");

/** All scratch state stays under /mnt/tmp when the host provides it. */
const SANDBOX_BASE = existsSync("/mnt/tmp") ? "/mnt/tmp/export-surface-tests" : tmpdir();

/** The scan profiles, in the same order the guard uses. */
export const PROFILES = ["default", "production"] as const;

export interface RunRecord {
  readonly status: string;
  readonly findings: number | null;
  readonly exitCode: number | null;
  /** Bytes as received; order-unstable across runs, so provenance only. */
  readonly rawSha256: string | null;
  /** Sorted population digest: the reproducible identity of a measurement. */
  readonly findingsSha256: string | null;
  readonly source?: string;
}

export interface FindingRecord {
  readonly identity: string;
  readonly kind: string;
  readonly module: string;
  readonly symbol: string;
  readonly namespace?: string;
  readonly profiles: readonly string[];
  readonly classification: string;
  readonly positions: Readonly<Record<string, Readonly<Record<string, number>>>>;
}

export interface DiagnosticRecord {
  readonly code: string;
  readonly message: string;
  readonly identity?: string;
  readonly status?: string;
  readonly ref?: string;
  readonly resolvedBy?: string;
  readonly reason?: string;
  readonly profiles?: readonly string[];
  readonly profile?: string;
  readonly declared?: readonly string[];
  readonly actual?: string | readonly string[];
  /** #101: the consumer set the tree derived, next to the one the ledger registered. */
  readonly shipped?: readonly string[];
  readonly missing?: readonly string[];
  readonly where?: string;
  readonly input?: string;
  readonly classification?: string;
  readonly module?: string;
  readonly symbol?: string;
  readonly hint?: string;
  readonly first?: string;
  readonly second?: string;
  readonly count?: number;
  readonly kind?: string;
  readonly shard?: string;
  readonly key?: string;
  readonly file?: string;
  readonly label?: string;
  readonly firstKind?: string;
  readonly toKind?: string;
  readonly chainTarget?: string;
  readonly cycleAt?: string;
  readonly reanchoredFrom?: string;
  /** Exception probe evidence (pi-workflow-simulator#99). */
  readonly exitCode?: number | null;
  readonly expectExit?: number;
  readonly timedOut?: boolean;
  readonly timeoutMs?: number;
  readonly extra?: readonly string[];
  readonly registered?: readonly string[];
  /** #102: the illegal consumer identifier(s) and the legal grammar echoed back. */
  readonly illegal?: readonly string[];
  readonly grammar?: readonly string[];
  /** #102: why a consumer derivation could not resolve (fail-closed channel). */
  readonly reasons?: readonly string[];
}

export interface Report {
  readonly census: {
    readonly knipVersion: string | null;
    readonly knipVersionSource: string;
    readonly source: string;
    readonly runs: Readonly<Record<string, RunRecord>>;
    /** Canonical preparation receipt (#100): what was built before the profiles ran. */
    readonly build: {
      readonly mode: string | null;
      readonly status: string;
      readonly prepared: boolean;
      readonly command?: readonly string[];
      readonly outputDir?: string;
      readonly requiredOutputs?: readonly string[];
      readonly exitCode?: number | null;
      readonly cleanProbeRemoved?: boolean;
      readonly missing?: readonly string[];
      readonly reason?: string;
      readonly stderr?: string;
      readonly replayDir?: string;
    };
    readonly findings: readonly FindingRecord[];
  };
  readonly registry: {
    readonly ok: boolean;
    readonly counts: Readonly<Record<string, number>>;
    /** Declared vs visited baseline shards: proves the loader read the whole ledger. */
    readonly shards: { readonly declared: readonly string[]; readonly visited: readonly string[] };
    /** Post-reanchor sizes: proves a reanchor moved a record instead of growing the ledger. */
    readonly reanchor: { readonly baselineBefore: number; readonly baselineAfter: number; readonly applied: number } | null;
    /** Signed freeze + committed-copy anchor: proves the ledger may only shrink (#89 section 4). */
    readonly baseline?: {
      readonly signed: { readonly count: number; readonly digest: string } | null;
      readonly actual: { readonly count: number; readonly digest: string };
      readonly anchor: {
        readonly status: string;
        readonly ref: string | null;
        readonly resolvedBy?: string;
        readonly added: readonly string[];
        readonly removed: readonly string[];
        readonly reason?: string;
      };
    } | null;
  };
  readonly fingerprint: { readonly ok: boolean };
  /** #101: derived consumer sets, so the cascade claim is auditable from the report alone. */
  readonly productionCascade: {
    readonly ok: boolean;
    readonly enrolled: number;
    readonly candidates: number;
    readonly unusedFiles: number | null;
    readonly records: readonly {
      readonly identity: string;
      readonly module: string;
      readonly symbol: string;
      readonly consumers: readonly string[];
    }[];
  };
  /** Exception runtime probes (#99): executed argv, real exit code, consumer-set accounting. */
  readonly probes?: {
    readonly ok: boolean;
    readonly results: readonly {
      readonly identity: string;
      readonly status: string;
      readonly probe: {
        readonly argv: readonly string[];
        readonly expectExit: number;
        readonly timeoutMs: number;
        readonly exitCode: number | null;
        readonly signal: string | null;
        readonly timedOut: boolean;
      };
      readonly consumers: {
        readonly ok: boolean;
        readonly registered: readonly string[];
        readonly actual: readonly string[];
        readonly missing: readonly string[];
        readonly extra: readonly string[];
      };
    }[];
  };
  /**
   * #102: the policy is executed, not declared as a gap. The two legal categories carry a
   * reviewed profile set and the diff runs `profilesBeyond` on both of them; the report
   * states the enforcement and the derivation path each side reads.
   */
  readonly policies?: {
    readonly legalProfileCheck: {
      readonly enforced: boolean;
      readonly code: string;
      readonly checkedCategories: readonly string[];
      readonly derivation: Readonly<Record<string, string>>;
      readonly reason: string;
    };
  };
  readonly diff: { readonly status: string; readonly reason: string };
  readonly summary: {
    readonly findingsTotal: number;
    readonly diagnosticsTotal: number;
    readonly byCode: Readonly<Record<string, number>>;
    readonly legal: number;
    /** #101: frozen production-cascade population, counted apart from legal and actionable. */
    readonly cascade: number;
    readonly cascadeExpansion: number;
    readonly actionable: number;
    readonly unclassified: number;
    readonly newFindings: number;
    readonly contractExpansion: number;
    readonly newProfile: number;
  };
  readonly diagnostics: readonly DiagnosticRecord[];
  readonly reportPath: string;
}

export interface EntryOptions {
  readonly root: string;
  readonly reportPath: string;
  readonly extraArgs?: readonly string[];
  readonly env?: Readonly<Record<string, string>>;
}

export interface EntryResult {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly reportText: string;
  readonly report: Report | null;
}

/** A test that expected a report should fail on the entry's own words, not on a TypeError. */
export function expectReport(result: EntryResult): Report {
  if (result.report === null) {
    throw new Error(`the entry wrote no machine report (status ${String(result.status)})\n${result.stderr}`);
  }
  return result.report;
}

export function makeSandboxRoot(prefix: string): string {
  mkdirSync(SANDBOX_BASE, { recursive: true });
  return mkdtempSync(join(SANDBOX_BASE, `${prefix}-`));
}

export function workspace(parent: string, name: string): string {
  const dir = join(parent, name);
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function cleanup(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
}

export function writeText(root: string, relative: string, content: string): void {
  const file = join(root, relative);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

export function readText(file: string): string {
  return readFileSync(file, "utf8");
}

export function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/** Materialise a fixture file (`*.ts.txt`) as live source. */
export function materialise(fixtureRelative: string, target: string, destination: string): void {
  writeText(destination, target, readText(join(FIXTURES, fixtureRelative)));
}

/**
 * A minimal project that the guard can measure: a publish chain (`package.json`
 * exports -> `dist` -> `src`) and a `knip.json` to bind.
 */
/**
 * The fixture's canonical census build (#100). It mirrors the production shape: remove the
 * output directory, then rebuild the two published targets. The removal is what proves
 * `mode=clean-build` - the guard plants a probe inside `dist` and refuses a command that
 * leaves it behind.
 */
export const FIXTURE_BUILD_SCRIPT = `import { mkdirSync, rmSync, writeFileSync } from "node:fs";

rmSync("dist", { recursive: true, force: true });
mkdirSync("dist/contracts", { recursive: true });
writeFileSync("dist/index.js", "export default 0;\\n");
writeFileSync("dist/contracts/index.js", "export {};\\n");
`;

export function writeProject(root: string): void {
  writeText(
    root,
    "package.json",
    `${JSON.stringify(
      {
        name: "export-surface-fixture",
        private: true,
        version: "0.0.0",
        type: "module",
        main: "./dist/index.js",
        exports: { ".": "./dist/index.js", "./contracts": "./dist/contracts/index.js" },
        // One script-level dynamic import, the shape #92 audited. Exception fixtures use it
        // as the consumer their `runtimeProbe.consumers` names (#99), so an authored ledger
        // is consistent with the tree instead of tripping the consumer-set comparison.
        scripts: {
          probe: `node --input-type=module -e "const m = await import('./src/probe.ts'); m.probeExport();" --`,
        },
      },
      null,
      2,
    )}\n`,
  );
  writeText(root, "tsconfig.build.json", `${JSON.stringify({ compilerOptions: { rootDir: "src", outDir: "dist" } }, null, 2)}\n`);
  writeText(root, "knip.json", `${JSON.stringify({}, null, 2)}\n`);
  writeText(root, "src/probe.ts", "export function probeExport(): void {}\n");
  // The tree the guard measures is only meaningful once it has been prepared (#100).
  writeText(root, "build.mjs", FIXTURE_BUILD_SCRIPT);
}

/** Copy a fixture replay directory into the workspace so tests can mutate one profile. */
export function writeReplay(root: string, overrides: Readonly<Record<string, string>> = {}): string {
  const replayDir = join(root, "replay");
  mkdirSync(replayDir, { recursive: true });
  for (const profile of PROFILES) {
    const content = overrides[profile] ?? readText(join(FIXTURES, "raw", `${profile}.json.txt`));
    writeFileSync(join(replayDir, `${profile}.json`), content);
  }
  return replayDir;
}

function readReport(file: string): Report {
  return JSON.parse(readText(file)) as Report;
}

/**
 * The variables a fixture run always owns. `PWS_EXPORT_BASELINE_REF` is the CI anchor: an
 * inherited value points at a commit the fixture repository does not contain, which would
 * turn every fixture into "anchor unavailable" and test the test environment instead of
 * the guard (#97). A test that wants CI-anchor behaviour passes `env` explicitly.
 */
const FIXTURE_OWNED_ENV = ["PWS_EXPORT_BASELINE_REF"] as const;

function entryEnv(overrides: Readonly<Record<string, string>> | undefined, scrubAnchor: boolean): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...process.env };
  if (scrubAnchor) for (const key of FIXTURE_OWNED_ENV) delete env[key];
  for (const [key, value] of Object.entries(overrides ?? {})) env[key] = value;
  return env;
}

export function runEntry(options: EntryOptions): EntryResult {
  const args = ["--root", options.root, "--report", options.reportPath, ...(options.extraArgs ?? [])];
  const result = spawnSync(process.execPath, [ENTRY, ...args], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    env: entryEnv(options.env, options.root !== REPO_ROOT),
  });
  const reportText = existsSync(options.reportPath) ? readText(options.reportPath) : "";
  return {
    status: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
    reportText,
    report: reportText === "" ? null : readReport(options.reportPath),
  };
}

/** Run the entry with no injected `--root`/`--report` (usage and default-path tests). */
export function runEntryRaw(args: readonly string[], env: Readonly<Record<string, string>> = {}): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [ENTRY, ...args], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    env: entryEnv(env, true),
  });
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

export function codes(report: Report): string[] {
  return [...new Set(report.diagnostics.map((item) => item.code))].sort();
}

export function diagnosticsFor(report: Report, code: string): DiagnosticRecord[] {
  return report.diagnostics.filter((item) => item.code === code);
}

export function findingsByModule(report: Report, prefix: string): FindingRecord[] {
  return report.census.findings.filter((finding) => finding.module.startsWith(prefix));
}
