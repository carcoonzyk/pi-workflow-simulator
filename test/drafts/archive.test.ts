import test from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, readFileSync, readdirSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadJsonScenario } from "../../src/scenario/json/index.ts";
import { draftRevisionPath, readDraftScenario, resolveDraftLocation, writeDraftScenario } from "../../src/drafts/index.ts";
import { draftDocument } from "../scenario/json/fixtures.ts";
import { draftBytes, makeDraftRoot, sha256 } from "./fixtures.ts";

/**
 * The revision archive's own transaction rules (lifecycle #40 section 2: "旧字节保存为
 * revisions/<name>.<oldSha>.scenario.json，open wx 永不覆盖"; ticket #60 review round 0
 * defect [archive-overwrite-unguarded]).
 *
 * An archive is evidence: the sha in its name is the only thing that makes it
 * trustworthy, so the writer must (a) never replace an archive that exists, (b)
 * reuse one that already holds exactly those bytes, and (c) abort the whole write
 * when the archive slot is unusable - the current draft must not move on a
 * half-finished transaction.
 */
const LOCATION = { incident: "pi-workflow-simulator#60", session: "20260101T000000000Z-0a0a0a0a", name: "lost-verdict" };

function locationOf(root: string) {
  return { draftsRoot: root, ...LOCATION };
}

function titled(title: string): Uint8Array {
  return draftBytes(draftDocument({ meta: { family: "workflow-closeout", name: "lost-verdict", title } }));
}

function pathsOf(root: string) {
  const resolved = resolveDraftLocation(locationOf(root));
  assert.equal(resolved.ok, true, "the fixture location must be well formed");
  if (!resolved.ok) throw new Error("unreachable");
  return resolved.value;
}

test("an archive that already holds other bytes stops the write and keeps the evidence", () => {
  const fixture = makeDraftRoot();
  try {
    const paths = pathsOf(fixture.draftsRoot);
    const first = titled("first");
    assert.equal(writeDraftScenario(locationOf(fixture.draftsRoot), first).ok, true);
    const archive = draftRevisionPath(paths, sha256(first));
    assert.equal(archive.ok, true);
    if (!archive.ok) return;

    // Right name, wrong bytes: this is exactly the evidence an unconditional write
    // would silently destroy.
    writeFileSync(archive.value, "TAMPERED");

    const written = writeDraftScenario(locationOf(fixture.draftsRoot), titled("second"));
    assert.equal(written.ok, false);
    assert.equal(written.ok ? "" : written.refusal.code, "revision-conflict");
    assert.equal(readFileSync(archive.value, "utf8"), "TAMPERED", "a conflicting archive is never overwritten");
    assert.equal(sha256(readFileSync(paths.currentPath)), sha256(first), "and the current draft never moved");
  } finally {
    fixture.dispose();
  }
});

test("an archive that already holds the same bytes is reused instead of rewritten", () => {
  const fixture = makeDraftRoot();
  try {
    const paths = pathsOf(fixture.draftsRoot);
    const first = titled("first");
    assert.equal(writeDraftScenario(locationOf(fixture.draftsRoot), first).ok, true);
    const archive = draftRevisionPath(paths, sha256(first));
    assert.equal(archive.ok, true);
    if (!archive.ok) return;

    // Pre-place the *correct* archive with a pinned mtime. Reuse must leave both the
    // inode and the mtime alone: an unconditional write would move the mtime, and an
    // unconditional rename would replace the inode.
    writeFileSync(archive.value, first);
    utimesSync(archive.value, 0, 0);
    const before = statSync(archive.value, { bigint: true });

    const written = writeDraftScenario(locationOf(fixture.draftsRoot), titled("second"));
    assert.equal(written.ok, true);
    if (!written.ok) return;
    assert.equal(written.receipt.revisionPath, archive.value, "the existing archive is the revision this write reports");
    const after = statSync(archive.value, { bigint: true });
    assert.equal(after.ino, before.ino, "an existing archive is opened, never replaced");
    assert.equal(after.mtimeNs, before.mtimeNs, "and never rewritten");
    assert.deepEqual(readFileSync(archive.value), Buffer.from(first));
  } finally {
    fixture.dispose();
  }
});

test("an unusable archive slot aborts the write before the current draft is replaced", () => {
  const fixture = makeDraftRoot();
  try {
    const paths = pathsOf(fixture.draftsRoot);
    const first = titled("first");
    assert.equal(writeDraftScenario(locationOf(fixture.draftsRoot), first).ok, true);
    const archive = draftRevisionPath(paths, sha256(first));
    assert.equal(archive.ok, true);
    if (!archive.ok) return;

    // A directory where the archive belongs: the failure happens *inside* the
    // archive step, after the old bytes were read and their digest computed.
    mkdirSync(archive.value);
    const second = titled("second");
    const written = writeDraftScenario(locationOf(fixture.draftsRoot), second);
    assert.equal(written.ok, false);
    assert.equal(written.ok ? "" : written.refusal.code, "unexpected-entry");

    // The interrupted transaction left the previous draft exactly where it was, and
    // it is still a readable, loadable document.
    assert.equal(sha256(readFileSync(paths.currentPath)), sha256(first), "current is still the old bytes");
    const read = readDraftScenario(locationOf(fixture.draftsRoot));
    assert.equal(read.ok ? read.file.sha256 : "", sha256(first));
    const loaded = loadJsonScenario({ path: paths.currentPath });
    assert.equal(loaded.ok, true, "an interrupted write never leaves a half document behind");
    assert.equal(loaded.ok ? loaded.scenario.document.meta.title : "", "first");
  } finally {
    fixture.dispose();
  }
});

test("an archives directory that refuses writes is a named refusal, not a half-written draft", () => {
  const fixture = makeDraftRoot();
  try {
    const paths = pathsOf(fixture.draftsRoot);
    const first = titled("first");
    assert.equal(writeDraftScenario(locationOf(fixture.draftsRoot), first).ok, true);
    const archivedBefore = readdirSync(paths.revisionsDir).length;

    chmodSync(paths.revisionsDir, 0o555);
    let written;
    try {
      written = writeDraftScenario(locationOf(fixture.draftsRoot), titled("second"));
    } finally {
      chmodSync(paths.revisionsDir, 0o755);
    }
    assert.equal(written.ok, false, "a filesystem that refuses the archive must refuse the write");
    assert.equal(written.ok ? "" : written.refusal.code, "io-failure");
    assert.equal(sha256(readFileSync(paths.currentPath)), sha256(first), "current is untouched by a failed transaction");
    assert.equal(readdirSync(paths.revisionsDir).length, archivedBefore, "and no half archive was left behind");
    assert.equal(readdirSync(paths.sessionDir).filter((name) => name.endsWith(".tmp")).length, 0, "no staging fragment survives either");

    // With the directory writable again the same write goes through: the refusal was
    // the archive slot, not a poisoned session.
    const retried = writeDraftScenario(locationOf(fixture.draftsRoot), titled("second"));
    assert.equal(retried.ok, true);
    assert.equal(retried.ok ? retried.receipt.mode : "", "updated");
  } finally {
    fixture.dispose();
  }
});

test("the archive directory holds no staging fragment after any write", () => {
  const fixture = makeDraftRoot();
  try {
    const paths = pathsOf(fixture.draftsRoot);
    assert.equal(writeDraftScenario(locationOf(fixture.draftsRoot), titled("first")).ok, true);
    assert.equal(writeDraftScenario(locationOf(fixture.draftsRoot), titled("second")).ok, true);
    const entries = readdirSync(paths.revisionsDir).sort();
    assert.equal(entries.length, 1);
    for (const entry of entries) {
      assert.match(entry, /^lost-verdict\.[0-9a-f]{64}\.scenario\.json$/u, "an archive lands on its final name, never on a fragment name");
      assert.equal(sha256(readFileSync(join(paths.revisionsDir, entry))), entry.slice("lost-verdict.".length, "lost-verdict.".length + 64));
    }
  } finally {
    fixture.dispose();
  }
});
