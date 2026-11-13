/**
 * Authored "probe project" fixture (pi-workflow-simulator#99).
 *
 * The exception mechanism must be provable on a **production-shaped** tree: a real
 * `package.json` whose scripts reach an export through a string dynamic import, a real
 * re-export chain from a barrel to the declaring module, and a real ledger. The fixture is
 * small (two modules, two scripts) but keeps every hop the production mechanism reads, so
 * a tooth here says something about the repository's own catalog exceptions instead of
 * about a helper that agrees with itself.
 *
 * Placement note: same file-domain reason as `harness.ts` - this lane may only add files
 * under `test/fixtures/export-surface/`, so the shared fixture module lives here.
 */
import { PROFILES, writeReplay, writeText } from "./harness.ts";

/** The declaration identity knip reports for the module that defines the symbol. */
export const CATALOG_MODULE_IDENTITY = "exports:src/catalog/command.ts#catalogIndexScript";
/** The re-export identity knip reports for the barrel that publishes the same symbol. */
export const CATALOG_BARREL_IDENTITY = "exports:src/catalog/index.ts#catalogIndexScript";

/**
 * A read-only probe that walks the same path the repository's own catalog scripts walk:
 * dynamic import of the barrel, then call the exported symbol. It never writes.
 */
export const PROBE_ARGV = [
  "node",
  "--input-type=module",
  "-e",
  "const m = await import('./src/catalog/index.ts'); if (typeof m.catalogIndexScript !== 'function') process.exit(3);",
  "--",
] as const;

/** The two package scripts that reach `catalogIndexScript`; both must be audited. */
export const CATALOG_CONSUMERS = ["package.json#scripts.catalog:index", "package.json#scripts.catalog:check"] as const;

/** Script *names* behind `CATALOG_CONSUMERS`, so a test can hand the writer a script list. */
export const CATALOG_SCRIPTS = ["catalog:index", "catalog:check"] as const;

/**
 * A third script that reaches the same export without the ledger knowing about it.
 *
 * The fixture ships it but does not authorise it: the consumer comparison has two
 * half-axes, and a tree that gained a consumer the ledger never registered is the one the
 * pre-#99 guard could not see at all (#99 review N5).
 */
export const EXTRA_CATALOG_SCRIPT = "catalog:audit";

/** That third script's consumer id, spelled exactly the way the guard spells consumers. */
export const EXTRA_CATALOG_CONSUMER = "package.json#scripts.catalog:audit";

/** Script bodies shaped exactly like the repository's catalog scripts (string dynamic import). */
const SCRIPT_BODIES: Readonly<Record<string, string>> = {
  "catalog:index": "node --input-type=module -e \"const m = await import('./src/catalog/index.ts'); m.catalogIndexScript(['build']);\" --",
  "catalog:check": "node --input-type=module -e \"const m = await import('./src/catalog/index.ts'); m.catalogIndexScript(['verify']);\" --",
  "catalog:audit": "node --input-type=module -e \"const m = await import('./src/catalog/index.ts'); m.catalogIndexScript(['audit']);\" --",
};

export interface ProbeProjectSpec {
  /** Which catalog scripts the tree keeps; dropping one removes a real consumer. */
  readonly scripts?: readonly string[];
}

/** Write the fixture project (package.json + a barrel -> declaration chain). */
export function writeProbeProject(root: string, spec: ProbeProjectSpec = {}): void {
  // Default = the two authorised scripts; a test that passes one more is deliberately
  // building a tree the ledger does not describe.
  const scripts = spec.scripts ?? CATALOG_SCRIPTS;
  const packageJson = {
    name: "export-surface-probe-fixture",
    private: true,
    version: "0.0.0",
    type: "module",
    main: "./dist/index.js",
    exports: { ".": "./dist/index.js" },
    scripts: Object.fromEntries(scripts.map((name) => [name, SCRIPT_BODIES[name] ?? ""])),
  };
  writeText(root, "package.json", `${JSON.stringify(packageJson, null, 2)}\n`);
  writeText(root, "knip.json", `${JSON.stringify({}, null, 2)}\n`);
  writeText(root, "tsconfig.build.json", `${JSON.stringify({ compilerOptions: { rootDir: "src", outDir: "dist" } }, null, 2)}\n`);
  writeText(root, "src/catalog/command.ts", "export function catalogIndexScript(argv: readonly string[]): number {\n  return argv.length;\n}\n");
  writeText(root, "src/catalog/index.ts", 'export {\n  catalogIndexScript,\n} from "./command.ts";\n');
}

/**
 * Replay census for the fixture. `identities` is writable so a test can make an identity
 * disappear from the census without touching the ledger (the STALE_EXCEPTION tooth).
 */
export function writeProbeReplay(root: string, identities: readonly string[] = [CATALOG_MODULE_IDENTITY, CATALOG_BARREL_IDENTITY]): string {
  const issues = identities.map((identity) => {
    const module = identity.slice(identity.indexOf(":") + 1, identity.indexOf("#"));
    const name = identity.slice(identity.indexOf("#") + 1);
    return { file: module, exports: [{ name, line: 1, col: 1, pos: 1 }] };
  });
  const raw = JSON.stringify({ issues });
  return writeReplay(root, { default: raw, production: raw });
}

/** A complete, well-formed structured probe (a test overrides one field to break it). */
export function runtimeProbe(overrides: Readonly<Record<string, unknown>> = {}): Record<string, unknown> {
  return { argv: [...PROBE_ARGV], expectExit: 0, timeout: 10_000, consumers: [...CATALOG_CONSUMERS], ...overrides };
}

/** The profiles every fixture exception covers. */
export const PROBE_PROFILES = [...PROFILES];
