import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DRAFT_TEMP_SUFFIX, NODE_FS_IO, draftRevisionPath, readDraftRevision, resolveDraftLocation, writeDraftScenario, type DraftIo } from "../../src/drafts/index.ts";
import { draftDocument } from "../scenario/json/fixtures.ts";
import { draftBytes, makeDraftRoot, sha256 } from "./fixtures.ts";

/**
 * The archive's publication ordering (pi-workflow-simulator#72).
 *
 * An archive's final name *is* an evidence claim: whoever reads
 * `revisions/<name>.<sha>.scenario.json` trusts the bytes to hash to `<sha>`.
 * The old writer created that name with `open(wx)` and then wrote the bytes, so a
 * reader - or a rival writer's `verifyArchive` - could observe the name while it
 * was still empty and be refused with `revision-conflict`. C6 reproduced the real
 * race (2 of 360 child writers); these legs reproduce it **deterministically** by
 * dying at one named filesystem operation through the `DraftIo` seam.
 *
 * The three crash points are the whole ordering:
 *
 * 1. publishing archive bytes through the final name (the old mechanism) - the
 *    final name becomes visible before its bytes are complete;
 * 2. dying after the archived bytes are staged but before the final name exists -
 *    only a `.tmp` fragment may survive;
 * 3. dying after the final name exists but before the fragment is removed - the
 *    name is complete and readable, and the fragment is inert.
 *
 * Nothing here sleeps or races: every interruption is one thrown seam call, and
 * the assertions run on the real tree afterwards.
 */
const LOCATION = { incident: "pi-workflow-simulator#72", session: "20260101T000000000Z-72a72a72", name: "half-published" };

function titled(title: string): Uint8Array {
  return draftBytes(draftDocument({ meta: { family: "workflow-closeout", name: "half-published", title } }));
}

function locationOf(root: string) {
  return { draftsRoot: root, ...LOCATION };
}

function pathsOf(root: string) {
  const resolved = resolveDraftLocation(locationOf(root));
  assert.equal(resolved.ok, true, "the fixture location must be well formed");
  if (!resolved.ok) throw new Error("unreachable");
  return resolved.value;
}

/** Every entry a reader can address as an archive (the `.tmp` fragments are inert). */
function visibleArchives(revisionsDir: string): string[] {
  return readdirSync(revisionsDir)
    .filter((name) => !name.endsWith(DRAFT_TEMP_SUFFIX))
    .sort();
}

function archiveShaOf(name: string): string {
  return name.slice(LOCATION.name.length + 1, LOCATION.name.length + 65);
}

/**
 * The old mechanism's window, made deterministic: `open(wx)` creates the final name
 * and the process dies before `write` runs. That is exactly the state C6's real
 * race produced (the empty digest `e3b0c44...`), without needing a second process.
 */
function dieAfterCreatingTheFinalName(): { readonly io: DraftIo; readonly finalNameWrites: string[] } {
  const finalNameWrites: string[] = [];
  const io: DraftIo = {
    ...NODE_FS_IO,
    writeFileExclusive(path, bytes) {
      if (!path.endsWith(DRAFT_TEMP_SUFFIX)) {
        finalNameWrites.push(path);
        // What `open(path, "wx")` leaves behind when the process dies before writing.
        writeFileSync(path, new Uint8Array(0), { flag: "wx" });
        throw new Error("simulated crash between open(wx) and write");
      }
      NODE_FS_IO.writeFileExclusive(path, bytes);
    },
  };
  return { io, finalNameWrites };
}

/** Dies just before a name would be published: the staged bytes exist, the name does not. */
function dieBeforePublishing(): { readonly io: DraftIo; readonly attempts: () => number } {
  let attempts = 0;
  const io: DraftIo = {
    ...NODE_FS_IO,
    link(from, to) {
      attempts += 1;
      throw new Error(`simulated crash before publishing ${to} from ${from}`);
    },
  };
  return { io, attempts: () => attempts };
}

/** Dies after the name is published, so the staged fragment's cleanup never runs. */
function dieAfterPublishing(): { readonly io: DraftIo; readonly attempts: () => number } {
  let attempts = 0;
  const io: DraftIo = {
    ...NODE_FS_IO,
    unlink(path) {
      attempts += 1;
      if (attempts === 1) throw new Error(`simulated crash before removing ${path}`);
      NODE_FS_IO.unlink(path);
    },
  };
  return { io, attempts: () => attempts };
}

test("archive bytes are never written through the final name, so no reader can observe a half archive", () => {
  const fixture = makeDraftRoot();
  try {
    const first = titled("first");
    assert.equal(writeDraftScenario(locationOf(fixture.draftsRoot), first).ok, true);
    const paths = pathsOf(fixture.draftsRoot);
    const { io, finalNameWrites } = dieAfterCreatingTheFinalName();

    const second = writeDraftScenario(locationOf(fixture.draftsRoot), titled("second"), io);

    // The red assertion of #72: opening the final archive name before its bytes are
    // complete is the window a rival reader can observe.
    assert.deepEqual(finalNameWrites, [], "the writer created an archive through its final name; a concurrent reader can see it before it is complete");
    assert.equal(second.ok, true, second.ok ? "" : `the write refused with ${second.refusal.code}: ${second.refusal.message}`);

    for (const name of visibleArchives(paths.revisionsDir)) {
      assert.equal(sha256(readFileSync(join(paths.revisionsDir, name))), archiveShaOf(name), `${name} is visible but does not hold the bytes it claims`);
    }
    // The next real writer must find a complete archive, not a revision-conflict.
    const third = writeDraftScenario(locationOf(fixture.draftsRoot), titled("third"));
    assert.equal(third.ok, true, third.ok ? "" : `a later writer was refused with ${third.refusal.code}: ${third.refusal.message}`);
    assert.equal(third.ok ? third.receipt.previousSha256 : "", sha256(titled("second")), "the later writer archived the complete previous bytes");
  } finally {
    fixture.dispose();
  }
});

test("an interruption before publication leaves no visible archive name, only an inert fragment", () => {
  const fixture = makeDraftRoot();
  try {
    const first = titled("first");
    assert.equal(writeDraftScenario(locationOf(fixture.draftsRoot), first).ok, true);
    const paths = pathsOf(fixture.draftsRoot);
    const interrupted = dieBeforePublishing();

    const second = writeDraftScenario(locationOf(fixture.draftsRoot), titled("second"), interrupted.io);
    assert.equal(interrupted.attempts(), 1, "the simulated interruption never reached the archive publication, so this leg proves nothing");
    assert.equal(second.ok, false);
    assert.equal(second.ok ? "" : second.refusal.code, "io-failure", "the interrupted publication is a named refusal");

    // Invariant 2: the final name either does not exist or still holds complete old
    // content; the only thing an interruption may add is a `.tmp` fragment.
    assert.deepEqual(visibleArchives(paths.revisionsDir), [], "an interrupted publication left a visible archive name");
    assert.equal(sha256(readFileSync(paths.currentPath)), sha256(first), "the current draft never moved on the interrupted archive");

    // Invariant: a real writer can retry and publish the complete archive.
    const third = writeDraftScenario(locationOf(fixture.draftsRoot), titled("second"));
    assert.equal(third.ok, true, third.ok ? "" : `the retry was refused with ${third.refusal.code}: ${third.refusal.message}`);
    const published = visibleArchives(paths.revisionsDir);
    assert.deepEqual(published, [`${LOCATION.name}.${sha256(first)}.scenario.json`], "the retry published exactly the previous bytes");
    assert.equal(sha256(readFileSync(join(paths.revisionsDir, published[0] ?? ""))), sha256(first));
  } finally {
    fixture.dispose();
  }
});

test("an interruption after publication leaves a complete, readable archive and an inert fragment", () => {
  const fixture = makeDraftRoot();
  try {
    const first = titled("first");
    assert.equal(writeDraftScenario(locationOf(fixture.draftsRoot), first).ok, true);
    const paths = pathsOf(fixture.draftsRoot);
    const interrupted = dieAfterPublishing();

    const second = writeDraftScenario(locationOf(fixture.draftsRoot), titled("second"), interrupted.io);
    assert.equal(interrupted.attempts() >= 1, true, "the simulated interruption never reached the publication cleanup, so this leg proves nothing");
    assert.equal(second.ok, true, second.ok ? "" : `the published write was refused with ${second.refusal.code}: ${second.refusal.message}`);

    const published = visibleArchives(paths.revisionsDir);
    assert.deepEqual(published, [`${LOCATION.name}.${sha256(first)}.scenario.json`], "the published name is the previous content sha");
    const archive = join(paths.revisionsDir, published[0] ?? "");
    assert.equal(sha256(readFileSync(archive)), sha256(first), "the visible name holds the complete bytes, interruption or not");

    // The reader verifies the published archive against its name, which is the
    // property a rival writer's verifyArchive relies on.
    const read = readDraftRevision(locationOf(fixture.draftsRoot), sha256(first));
    assert.equal(read.ok, true);
    if (read.ok) assert.equal(read.file.sha256, sha256(first), "the reader verifies the archive against the sha in its name");

    assert.equal(sha256(readFileSync(paths.currentPath)), sha256(titled("second")), "the current draft moved only after a complete archive existed");
    const third = writeDraftScenario(locationOf(fixture.draftsRoot), titled("third"));
    assert.equal(third.ok, true, "the leftover fragment does not block the next transaction");
  } finally {
    fixture.dispose();
  }
});

test("a raced archive whose bytes do not match its name is refused, not trusted", () => {
  const fixture = makeDraftRoot();
  try {
    const first = titled("first");
    assert.equal(writeDraftScenario(locationOf(fixture.draftsRoot), first).ok, true);
    const paths = pathsOf(fixture.draftsRoot);
    const archive = draftRevisionPath(paths, sha256(first));
    assert.equal(archive.ok, true);
    if (!archive.ok) return;
    // A rival's evidence that carries the right name and the wrong bytes.
    writeFileSync(archive.value, "TAMPERED");

    // Force the race's shape deterministically: the pre-check cannot see the rival
    // (the read reports ENOENT), and the publication loses to it (EEXIST).
    let precheck = true;
    const io: DraftIo = {
      ...NODE_FS_IO,
      readFile(path) {
        if (path === archive.value && precheck) {
          precheck = false;
          const missing = new Error(`ENOENT: no such file or directory, open '${path}'`) as NodeJS.ErrnoException;
          missing.code = "ENOENT";
          throw missing;
        }
        return NODE_FS_IO.readFile(path);
      },
      link(from, to) {
        if (to === archive.value) {
          const exists = new Error(`EEXIST: file already exists, link '${from}' -> '${to}'`) as NodeJS.ErrnoException;
          exists.code = "EEXIST";
          throw exists;
        }
        NODE_FS_IO.link(from, to);
      },
    };
    const second = writeDraftScenario(locationOf(fixture.draftsRoot), titled("second"), io);

    assert.equal(second.ok, false);
    assert.equal(second.ok ? "" : second.refusal.code, "revision-conflict", "evidence whose name and bytes disagree is never overwritten or trusted");
    assert.equal(readFileSync(archive.value, "utf8"), "TAMPERED", "the conflicting archive is left exactly as found");
    assert.equal(sha256(readFileSync(paths.currentPath)), sha256(first), "the current draft never moved on a conflicting archive");
    assert.equal(readdirSync(paths.revisionsDir).filter((name) => name.endsWith(DRAFT_TEMP_SUFFIX)).length, 0, "the losing publication removed its own fragment");
  } finally {
    fixture.dispose();
  }
});
