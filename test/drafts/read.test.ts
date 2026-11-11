import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { draftRevisionPath, readDraftRevision, readDraftScenario, resolveDraftLocation, writeDraftScenario } from "../../src/drafts/index.ts";
import { draftDocument } from "../scenario/json/fixtures.ts";
import { draftBytes, makeDraftRoot, sha256 } from "./fixtures.ts";

/**
 * Reading a draft and its revisions (lifecycle #40 section 2: "loader 可同时读取
 * current 和指定 revisions，content sha 去重"; ticket #60).
 *
 * A revision is addressed by its **content sha**, never by an ordinal or a
 * timestamp: the digest in the name is checked against the bytes on read, so a
 * tampered or half-written archive is a named refusal instead of evidence.
 */
const LOCATION = { incident: "pi-workflow-simulator#60", session: "20260101T000000000Z-0a0a0a0a", name: "lost-verdict" };

function locationOf(root: string) {
  return { draftsRoot: root, ...LOCATION };
}

test("current reads back the bytes and digest the writer reported", () => {
  const fixture = makeDraftRoot();
  try {
    const bytes = draftBytes(draftDocument());
    const written = writeDraftScenario(locationOf(fixture.draftsRoot), bytes);
    assert.equal(written.ok, true);
    const read = readDraftScenario(locationOf(fixture.draftsRoot));
    assert.equal(read.ok, true);
    if (!read.ok) return;
    assert.deepEqual(Buffer.from(read.file.bytes), Buffer.from(bytes));
    assert.equal(read.file.sha256, sha256(bytes));
    assert.equal(written.ok ? written.receipt.path : "", read.file.path);
  } finally {
    fixture.dispose();
  }
});

test("a missing draft is a named refusal, not an empty read", () => {
  const fixture = makeDraftRoot();
  try {
    const read = readDraftScenario(locationOf(fixture.draftsRoot));
    assert.equal(read.ok ? "" : read.refusal.code, "current-missing");
  } finally {
    fixture.dispose();
  }
});

test("an old revision is read by its exact sha and only for that sha", () => {
  const fixture = makeDraftRoot();
  try {
    const old = draftBytes(draftDocument({ meta: { family: "workflow-closeout", name: "lost-verdict", title: "Old" } }));
    const fresh = draftBytes(draftDocument({ meta: { family: "workflow-closeout", name: "lost-verdict", title: "Fresh" } }));
    assert.equal(writeDraftScenario(locationOf(fixture.draftsRoot), old).ok, true);
    assert.equal(writeDraftScenario(locationOf(fixture.draftsRoot), fresh).ok, true);

    const readOld = readDraftRevision(locationOf(fixture.draftsRoot), sha256(old));
    assert.equal(readOld.ok, true);
    if (!readOld.ok) return;
    assert.deepEqual(Buffer.from(readOld.file.bytes), Buffer.from(old));
    assert.equal(readOld.file.sha256, sha256(old));

    const readFresh = readDraftRevision(locationOf(fixture.draftsRoot), sha256(fresh));
    assert.equal(readFresh.ok ? "" : readFresh.refusal.code, "revision-missing", "current is not a revision");
    const readUnknown = readDraftRevision(locationOf(fixture.draftsRoot), "b".repeat(64));
    assert.equal(readUnknown.ok ? "" : readUnknown.refusal.code, "revision-missing");
  } finally {
    fixture.dispose();
  }
});

test("a revision whose bytes no longer match its name is refused, not trusted", () => {
  const fixture = makeDraftRoot();
  try {
    const old = draftBytes(draftDocument());
    assert.equal(writeDraftScenario(locationOf(fixture.draftsRoot), old).ok, true);
    assert.equal(writeDraftScenario(locationOf(fixture.draftsRoot), draftBytes(draftDocument({ args: { wave: "W2" } }))).ok, true);

    const paths = resolveDraftLocation(locationOf(fixture.draftsRoot));
    assert.equal(paths.ok, true);
    if (!paths.ok) return;
    const archived = draftRevisionPath(paths.value, sha256(old));
    assert.equal(archived.ok, true);
    if (!archived.ok) return;
    writeFileSync(archived.value, "TAMPERED");

    const read = readDraftRevision(locationOf(fixture.draftsRoot), sha256(old));
    assert.equal(read.ok ? "" : read.refusal.code, "revision-sha-mismatch");
  } finally {
    fixture.dispose();
  }
});

test("a malformed revision key is refused before any path is built", () => {
  const fixture = makeDraftRoot();
  try {
    mkdirSync(join(fixture.draftsRoot, LOCATION.incident, LOCATION.session, "revisions"), { recursive: true });
    writeFileSync(join(fixture.draftsRoot, LOCATION.incident, LOCATION.session, LOCATION.name + ".scenario.json"), "{}");
    for (const bad of ["..", "", "a".repeat(64).toUpperCase(), "a".repeat(64) + "/../../x"]) {
      const read = readDraftRevision(locationOf(fixture.draftsRoot), bad);
      assert.equal(read.ok ? "" : read.refusal.code, "invalid-segment", `${JSON.stringify(bad)} is not a content sha`);
    }
  } finally {
    fixture.dispose();
  }
});

test("a symlinked revisions directory blocks that read and only that read", () => {
  const fixture = makeDraftRoot();
  try {
    const bytes = draftBytes(draftDocument());
    assert.equal(writeDraftScenario(locationOf(fixture.draftsRoot), bytes).ok, true);
    assert.equal(writeDraftScenario(locationOf(fixture.draftsRoot), draftBytes(draftDocument({ args: { wave: "W3" } }))).ok, true);
    const paths = resolveDraftLocation(locationOf(fixture.draftsRoot));
    assert.equal(paths.ok, true);
    if (!paths.ok) return;

    // The archive is moved out of the way and replaced by a link to an outside tree.
    rmSync(paths.value.revisionsDir, { recursive: true, force: true });
    const elsewhere = fixture.write("outside/revisions-marker", "x");
    symlinkSync(join(elsewhere, ".."), paths.value.revisionsDir);

    const revision = readDraftRevision(locationOf(fixture.draftsRoot), sha256(bytes));
    assert.equal(revision.ok ? "" : revision.refusal.code, "symlink-target");
    const current = readDraftScenario(locationOf(fixture.draftsRoot));
    assert.equal(current.ok, true, "reading the current draft does not depend on the archive directory");
  } finally {
    fixture.dispose();
  }
});

test("readFileSync of the current path is what readers see, not a stale cache", () => {
  const fixture = makeDraftRoot();
  try {
    const paths = resolveDraftLocation(locationOf(fixture.draftsRoot));
    assert.equal(paths.ok, true);
    if (!paths.ok) return;
    const first = draftBytes(draftDocument({ meta: { family: "workflow-closeout", name: "lost-verdict", title: "First" } }));
    const second = draftBytes(draftDocument({ meta: { family: "workflow-closeout", name: "lost-verdict", title: "Second" } }));
    assert.equal(writeDraftScenario(locationOf(fixture.draftsRoot), first).ok, true);
    assert.equal(sha256(readFileSync(paths.value.currentPath)), sha256(first));
    assert.equal(writeDraftScenario(locationOf(fixture.draftsRoot), second).ok, true);
    assert.equal(sha256(readFileSync(paths.value.currentPath)), sha256(second), "the same path now holds the new bytes");
  } finally {
    fixture.dispose();
  }
});
