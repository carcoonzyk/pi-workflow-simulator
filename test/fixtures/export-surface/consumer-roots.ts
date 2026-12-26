/**
 * Authored "consumer roots" fixture (pi-workflow-simulator#102).
 *
 * The exception consumer grammar was widened from `package.json#scripts.<name>` to the
 * three forms the tree can actually verify, so the fixture that proves it must materialise
 * each form as **real files on disk**, not as parser input:
 *
 * - a script whose body carries the string dynamic import (`package.json#scripts.<name>`);
 * - the package's own extension route (`package.json#pi.extensions.<index>`), which is the
 *   only legal way to name a `dist` consumer: `./dist` becomes `dist/index.js`, which
 *   `tsconfig.build.json` maps back to `src/index.ts`, whose re-export chain reaches the
 *   declaring module;
 * - a first-party runtime file outside the census (`file#tools/<path>`) that imports or
 *   re-exports the symbol; the shipped tree (`src/`) and the tests are refused by grammar,
 *   because the first is what the census already measures and the second is not shipment
 *   evidence.
 *
 * Placement note: same file-domain reason as `harness.ts` - this lane may only add files
 * under `test/fixtures/export-surface/`, so the shared fixture module lives here.
 */
import { FIXTURE_BUILD_SCRIPT, PROFILES, writeReplay, writeText } from "./harness.ts";
import { CATALOG_BARREL_IDENTITY, CATALOG_MODULE_IDENTITY, PROBE_ARGV } from "./probe-project.ts";

/** The script form: one body with the audited string dynamic import. */
export const SCRIPT_NAME = "catalog:check";
export const SCRIPT_CONSUMER = "package.json#scripts.catalog:check";

/** The extension form: `./dist` -> `dist/index.js` -> `src/index.ts`. */
export const EXTENSION_CONSUMER = "package.json#pi.extensions.0";

/** The first-party runtime file form. */
export const TOOLS_FILE = "tools/catalog-consumer.mjs";
export const TOOLS_CONSUMER = "file#tools/catalog-consumer.mjs";

/** Every consumer the default fixture tree really has, in the guard's spelling. */
export const REGISTERED_CONSUMERS = [SCRIPT_CONSUMER, EXTENSION_CONSUMER, TOOLS_CONSUMER] as const;

/** A symbol on the published surface (`package.json#exports["."]` -> `src/index.ts`). */
export const SURFACE_IDENTITY = "exports:src/index.ts#catalogIndexScript";

/** An identity under the vendored tree, so vendor parity can be exercised. */
export const VENDOR_IDENTITY = "exports:src/vendor/pi-subagents/probe.ts#vendoredProbe";

const SCRIPT_BODY = `node --input-type=module -e "const m = await import('./src/catalog/index.ts'); m.catalogIndexScript(['verify']);" --`;

const TOOLS_BODY = `import { catalogIndexScript } from "../src/catalog/index.ts";

export const reach = catalogIndexScript;
`;

export interface ConsumerProjectSpec {
  /** Script names the tree keeps; an empty list removes the script consumer entirely. */
  readonly scripts?: readonly string[] | undefined;
  /** `package.json.pi.extensions`; `null` omits the key, so no extension consumer can derive. */
  readonly extensions?: readonly string[] | null | undefined;
  /** File path -> contents under the repository root; defaults to the one tools consumer. */
  readonly tools?: Readonly<Record<string, string>> | undefined;
}

/** Write the production-shaped fixture project: publish chain, extension route, tools file. */
export function writeConsumerProject(root: string, spec: ConsumerProjectSpec = {}): void {
  const scripts = spec.scripts ?? [SCRIPT_NAME];
  const extensions = spec.extensions === undefined ? ["./dist"] : spec.extensions;
  const tools = spec.tools ?? { [TOOLS_FILE]: TOOLS_BODY };
  const packageJson = {
    name: "export-surface-consumer-grammar-fixture",
    private: true,
    version: "0.0.0",
    type: "module",
    main: "./dist/index.js",
    exports: { ".": "./dist/index.js" },
    ...(extensions === null ? {} : { pi: { extensions: [...extensions] } }),
    scripts: Object.fromEntries(scripts.map((name) => [name, SCRIPT_BODY])),
  };
  writeText(root, "package.json", `${JSON.stringify(packageJson, null, 2)}\n`);
  writeText(root, "knip.json", `${JSON.stringify({}, null, 2)}\n`);
  writeText(root, "tsconfig.build.json", `${JSON.stringify({ compilerOptions: { rootDir: "src", outDir: "dist" } }, null, 2)}\n`);
  writeText(root, "src/catalog/command.ts", "export function catalogIndexScript(argv: readonly string[]): number {\n  return argv.length;\n}\n");
  writeText(root, "src/catalog/index.ts", 'export {\n  catalogIndexScript,\n} from "./command.ts";\n');
  // The extension route points at src/index.ts, which re-exports the symbol: that is the
  // chain the guard must walk from `dist/index.js` back to the declaring module.
  writeText(root, "src/index.ts", 'export { catalogIndexScript } from "./catalog/index.ts";\n');
  for (const [path, content] of Object.entries(tools)) writeText(root, path, content);
  writeText(root, "build.mjs", FIXTURE_BUILD_SCRIPT);
}

export interface ConsumerReplaySpec {
  readonly default?: readonly string[] | undefined;
  readonly production?: readonly string[] | undefined;
}

/** Replay census: per profile identities, so a profile set is authored, never inferred. */
export function writeConsumerReplay(root: string, spec: ConsumerReplaySpec = {}): string {
  const render = (identities: readonly string[]): string =>
    JSON.stringify({
      issues: identities.map((identity) => {
        const module = identity.slice(identity.indexOf(":") + 1, identity.indexOf("#"));
        const name = identity.slice(identity.indexOf("#") + 1);
        return { file: module, exports: [{ name, line: 1, col: 1, pos: 1 }] };
      }),
    });
  const fallback = [CATALOG_MODULE_IDENTITY, CATALOG_BARREL_IDENTITY];
  const defaults = spec.default ?? fallback;
  return writeReplay(root, { default: render(defaults), production: render(spec.production ?? defaults) });
}

/** A probe that reaches the fixture's barrel exactly the way its script does. */
export function consumerProbe(overrides: Readonly<Record<string, unknown>> = {}): Record<string, unknown> {
  return { argv: [...PROBE_ARGV], expectExit: 0, timeout: 10_000, consumers: [...REGISTERED_CONSUMERS], ...overrides };
}

/** The ledger's exception side: both catalog identities, both carrying all three consumers. */
export function consumerExceptions(overrides: (identity: string) => Readonly<Record<string, unknown>> = () => ({})): Record<string, unknown>[] {
  return [CATALOG_MODULE_IDENTITY, CATALOG_BARREL_IDENTITY].map((identity) => ({
    identity,
    owner: "project-owner",
    reason: "dynamic entry and dist route reach a symbol the static census cannot see",
    evidence: ["package.json#pi.extensions", "package.json#scripts.catalog:check"],
    reviewTrigger: "entry, extension route or consumer file changes",
    profiles: [...PROFILES],
    runtimeProbe: consumerProbe(),
    ...overrides(identity),
  }));
}
