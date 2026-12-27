import { spawn } from "node:child_process";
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

/**
 * A **second process** writing through the same helper (ticket #60 review round 0
 * defect [concurrency-nominal]).
 *
 * `Promise.all` over a synchronous filesystem call is not concurrency: node runs
 * them one after another, so an "interleaved" test only ever proves the serial
 * case. Real concurrency needs a second OS process, and that is what this child
 * buys: the writers below really do race on `rename` and on the archive's `wx`.
 */
const DRAFTS_MODULE_URL = new URL("../../src/drafts/index.ts", import.meta.url).href;

const CHILD_WRITER = `import { readFileSync } from "node:fs";
import { writeDraftScenario } from ${JSON.stringify(DRAFTS_MODULE_URL)};

const [draftsRoot, incident, session, name, payload] = process.argv.slice(2);
const result = writeDraftScenario({ draftsRoot, incident, session, name }, readFileSync(payload));
process.stdout.write(
  JSON.stringify(
    result.ok
      ? { ok: true, mode: result.receipt.mode, sha256: result.receipt.sha256 }
      : { ok: false, code: result.refusal.code, message: result.refusal.message },
  ) + "\\n",
);
process.exitCode = result.ok ? 0 : 3;
`;

export interface ChildWriterJob {
  readonly incident: string;
  readonly session: string;
  readonly name: string;
  readonly bytes: Uint8Array;
}

export interface ChildWriterResult {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/**
 * Starts one writer process per job and only then waits, so the writes overlap.
 * A non-zero exit or unparseable stdout is the caller's to assert on - this
 * helper never hides a failed child.
 */
export function runChildWriters(fixture: DraftRootFixture, jobs: readonly ChildWriterJob[]): Promise<readonly ChildWriterResult[]> {
  const script = join(fixture.root, "draft-writer.mjs");
  writeFileSync(script, CHILD_WRITER);
  const started = jobs.map((job, index) => {
    const payload = join(fixture.root, `payload-${index}.bin`);
    writeFileSync(payload, job.bytes);
    return new Promise<ChildWriterResult>((resolve, reject) => {
      const child = spawn(process.execPath, [script, fixture.draftsRoot, job.incident, job.session, job.name, payload], {
        stdio: ["ignore", "pipe", "pipe"],
      });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (chunk: Buffer) => {
        stdout += String(chunk);
      });
      child.stderr.on("data", (chunk: Buffer) => {
        stderr += String(chunk);
      });
      child.on("error", reject);
      child.on("close", (code) => resolve({ code, stdout: stdout.trim(), stderr: stderr.trim() }));
    });
  });
  return Promise.all(started);
}

/**
 * One child's structured answer; a refusal is data, so the caller can name the code
 * *and* the reason. The message matters (pi-workflow-simulator#70 instance 2): a
 * concurrent writer may legitimately lose a race and be refused, and the test has to
 * be able to tell that named refusal from a crash or an unnamed one.
 */
export interface ChildWriterAnswer {
  readonly ok: boolean;
  readonly mode?: string;
  readonly sha256?: string;
  readonly code?: string;
  readonly message?: string;
}

export function childAnswer(result: ChildWriterResult): ChildWriterAnswer {
  return JSON.parse(result.stdout) as ChildWriterAnswer;
}
