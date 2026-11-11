import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { json } from "../scenario/json/fixtures.ts";
import { DRAFTS_SUBDIR } from "../../src/drafts/index.ts";

/**
 * Filesystem fixtures for the draft-writer lane (B1, pi-workflow-simulator#60).
 *
 * Temporary roots come from exactly one place: `PWS_TEST_TMP`, defaulting to
 * `/mnt/tmp/pws-tests`. This repository bans `os.tmpdir()` (the host's scratch
 * area is /mnt/tmp and /tmp is not on it), so the fallback is a fixed path
 * instead of the platform directory - a test that silently wrote to /tmp would
 * both violate the host rule and escape the evidence tree.
 *
 * Every case gets its own root below that base, and every case removes it in
 * `finally`; the `dispose` counter in the suite proves the cleanup ran.
 */
export const PWS_TEST_TMP = process.env["PWS_TEST_TMP"] ?? "/mnt/tmp/pws-tests";

let disposed = 0;

/** How many fixture roots this process has removed (cleanup is asserted, not assumed). */
export function disposedRoots(): number {
  return disposed;
}

export interface DraftRootFixture {
  /** realpath of the fixture root: the package-shaped root a drafts tree lives in. */
  readonly root: string;
  /** `<root>/scenarios/drafts`. */
  readonly draftsRoot: string;
  /** Writes a fixture file at `relativePath` (relative to `root`) and returns its absolute path. */
  write(relativePath: string, content: string | Uint8Array): string;
  /** Creates a symlink at `relativePath` pointing at `target`; returns the link path. */
  link(target: string, relativePath: string): string;
  dispose(): void;
}

export function makeDraftRoot(prefix = "b1-drafts-"): DraftRootFixture {
  mkdirSync(PWS_TEST_TMP, { recursive: true });
  const root = realpathSync(mkdtempSync(join(PWS_TEST_TMP, prefix)));
  let disposedHere = false;
  return {
    root,
    draftsRoot: join(root, DRAFTS_SUBDIR),
    write(relativePath: string, content: string | Uint8Array): string {
      const path = join(root, relativePath);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, content);
      return path;
    },
    link(target: string, relativePath: string): string {
      const path = join(root, relativePath);
      mkdirSync(dirname(path), { recursive: true });
      symlinkSync(target, path);
      return path;
    },
    dispose(): void {
      if (disposedHere) return;
      disposedHere = true;
      rmSync(root, { recursive: true, force: true });
      disposed += 1;
    },
  };
}

/** sha256 of exactly these bytes; the same digest the writer reports. */
export function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** The bytes a document is written as: the repository's one JSON serializer. */
export function draftBytes(document: unknown): Uint8Array {
  return Buffer.from(json(document), "utf8");
}
