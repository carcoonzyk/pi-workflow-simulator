import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { sha256Bytes } from "../../src/vendor/manifest.ts";

/**
 * A throw-away repository root holding a copy of selected manifest entries and
 * the vendored files they own.
 *
 * Every write re-records the entry's `vendoredSha256`, so the digest check is
 * blind on purpose: the rule under test is then the only detector left standing.
 * The fixture never writes into the real checkout and always lives under
 * /mnt/tmp (the repository forbids /tmp).
 */
export const MANIFEST_DIR = "src/vendor/manifest";

export interface Fixture {
  readonly root: string;
  /** Rewrites vendored bytes and re-records their digest, blinding the digest check. */
  write(vendoredPath: string, bytes: string): void;
  /** Rewrites one entry's transformedRegion in the copied manifest. */
  setRule(name: string, rule: string): void;
  dispose(): void;
}

export function newFixture(sourceRoot: string, entries: readonly string[], vendoredPaths: readonly string[]): Fixture {
  const root = mkdtempSync("/mnt/tmp/pi-workflow-simulator-projection-");
  mkdirSync(join(root, MANIFEST_DIR), { recursive: true });
  for (const name of entries) {
    writeFileSync(join(root, MANIFEST_DIR, `${name}.json`), readFileSync(join(sourceRoot, MANIFEST_DIR, `${name}.json`)));
  }
  for (const vendoredPath of vendoredPaths) {
    mkdirSync(dirname(join(root, vendoredPath)), { recursive: true });
    writeFileSync(join(root, vendoredPath), readFileSync(join(sourceRoot, vendoredPath)));
  }
  const write = (vendoredPath: string, bytes: string): void => {
    writeFileSync(join(root, vendoredPath), bytes);
    const owner = entries.find((name) => {
      const raw = JSON.parse(readFileSync(join(root, MANIFEST_DIR, `${name}.json`), "utf8")) as { vendoredPath?: string };
      return raw.vendoredPath === vendoredPath;
    });
    assert.ok(owner, `no fixture manifest entry owns ${vendoredPath}`);
    const manifestPath = join(root, MANIFEST_DIR, `${owner}.json`);
    const raw = JSON.parse(readFileSync(manifestPath, "utf8")) as Record<string, unknown>;
    raw["vendoredSha256"] = sha256Bytes(bytes);
    writeFileSync(manifestPath, JSON.stringify(raw));
  };
  const setRule = (name: string, rule: string): void => {
    const manifestPath = join(root, MANIFEST_DIR, `${name}.json`);
    const raw = JSON.parse(readFileSync(manifestPath, "utf8")) as Record<string, unknown>;
    assert.notEqual(raw["transformedRegion"], rule, "the rule mutation must change the declaration");
    raw["transformedRegion"] = rule;
    writeFileSync(manifestPath, JSON.stringify(raw));
  };
  return { root, write, setRule, dispose: () => rmSync(root, { recursive: true, force: true }) };
}
