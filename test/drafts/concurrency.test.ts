import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { readDraftRevision, readDraftScenario, resolveDraftLocation, writeDraftScenario } from "../../src/drafts/index.ts";
import { draftDocument } from "../scenario/json/fixtures.ts";
import { draftBytes, makeDraftRoot, sha256 } from "./fixtures.ts";

/**
 * Concurrency and retention (lifecycle #40 Q2/Q9 items 1-3; ticket #60).
 *
 * The isolation rule is structural: two sessions of one incident never share a
 * `current` path, so "last writer wins" can only ever happen inside one session.
 * Within a session the writer must leave a state a reader can explain: the
 * current file is one complete document, every revision file hashes to the sha
 * in its own name, and no staging fragment is left behind.
 */
const INCIDENT = "pi-workflow-simulator#60";

function bytesFor(title: string): Uint8Array {
  return draftBytes(draftDocument({ meta: { family: "workflow-closeout", name: "lost-verdict", title } }));
}

test("two sessions of one incident keep separate currents under interleaved writes", async () => {
  const fixture = makeDraftRoot();
  try {
    const a = { incident: INCIDENT, session: "session-a", name: "lost-verdict" };
    const b = { incident: INCIDENT, session: "session-b", name: "lost-verdict" };
    const bytesA = bytesFor("session a");
    const bytesB = bytesFor("session b");

    const [ra, rb] = await Promise.all([
      Promise.resolve().then(() => writeDraftScenario({ draftsRoot: fixture.draftsRoot, ...a }, bytesA)),
      Promise.resolve().then(() => writeDraftScenario({ draftsRoot: fixture.draftsRoot, ...b }, bytesB)),
    ]);
    assert.equal(ra.ok, true);
    assert.equal(rb.ok, true);
    assert.notEqual(ra.ok ? ra.receipt.path : "a", rb.ok ? rb.receipt.path : "b", "the two sessions cannot share a current path");

    const readA = readDraftScenario({ draftsRoot: fixture.draftsRoot, ...a });
    const readB = readDraftScenario({ draftsRoot: fixture.draftsRoot, ...b });
    assert.equal(readA.ok ? readA.file.sha256 : "", sha256(bytesA));
    assert.equal(readB.ok ? readB.file.sha256 : "", sha256(bytesB));
    assert.deepEqual(readdirSync(join(fixture.draftsRoot, INCIDENT)).sort(), ["session-a", "session-b"]);
  } finally {
    fixture.dispose();
  }
});

test("interleaved writes to one session leave one complete current and a consistent archive", async () => {
  const fixture = makeDraftRoot();
  try {
    const location = { draftsRoot: fixture.draftsRoot, incident: INCIDENT, session: "shared", name: "lost-verdict" };
    const versions = ["v1", "v2", "v3", "v4"].map(bytesFor);
    const receipts = await Promise.all(versions.map((bytes) => Promise.resolve().then(() => writeDraftScenario(location, bytes))));
    for (const receipt of receipts) assert.equal(receipt.ok, true);

    const paths = resolveDraftLocation(location);
    assert.equal(paths.ok, true);
    if (!paths.ok) return;
    const currentBytes = readFileSync(paths.value.currentPath);
    const currentSha = sha256(currentBytes);
    assert.ok(versions.map(sha256).includes(currentSha), "current is one of the written versions, never a mixture");
    assert.equal(existsSync(paths.value.currentPath), true);
    assert.doesNotThrow(() => JSON.parse(currentBytes.toString("utf8")), "a reader never sees a half-written document");

    const archive = readdirSync(paths.value.revisionsDir).sort();
    assert.equal(archive.length, 3, "three of the four distinct contents must have been archived");
    for (const name of archive) {
      const sha = name.slice(`lost-verdict.`.length, `lost-verdict.`.length + 64);
      assert.equal(sha256(readFileSync(join(paths.value.revisionsDir, name))), sha, `${name} must hash to its own name`);
    }
    assert.equal(readdirSync(paths.value.sessionDir).filter((name) => name.endsWith(".tmp")).length, 0, "no staging fragment survives");
  } finally {
    fixture.dispose();
  }
});

test("sequential edits retain every distinct content sha (nothing is auto-deleted)", () => {
  const fixture = makeDraftRoot();
  try {
    const location = { incident: INCIDENT, session: "retain", name: "lost-verdict" };
    const versions = Array.from({ length: 12 }, (_unused, index) => bytesFor(`title ${index}`));
    for (const bytes of versions) assert.equal(writeDraftScenario({ ...location, draftsRoot: fixture.draftsRoot }, bytes).ok, true);

    const paths = resolveDraftLocation({ ...location, draftsRoot: fixture.draftsRoot });
    assert.equal(paths.ok, true);
    if (!paths.ok) return;
    assert.deepEqual(
      readdirSync(paths.value.revisionsDir).sort(),
      versions.slice(0, -1).map((bytes) => `lost-verdict.${sha256(bytes)}.scenario.json`).sort(),
      "eleven distinct contents, eleven exact revisions",
    );
    // The chain is re-readable end to end: this is the "旧 revision 按 sha 精确读取" leg.
    for (const bytes of versions.slice(0, -1)) {
      const read = readDraftRevision({ ...location, draftsRoot: fixture.draftsRoot }, sha256(bytes));
      assert.equal(read.ok, true);
      assert.deepEqual(Buffer.from(read.ok ? read.file.bytes : new Uint8Array()), Buffer.from(bytes), "each revision is byte-exact");
    }
    const current = readDraftScenario({ ...location, draftsRoot: fixture.draftsRoot });
    assert.equal(current.ok ? current.file.sha256 : "", sha256(versions.at(-1) ?? new Uint8Array()), "current stays the newest");
  } finally {
    fixture.dispose();
  }
});
