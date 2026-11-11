import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { readDraftRevision, readDraftScenario, resolveDraftLocation, writeDraftScenario } from "../../src/drafts/index.ts";
import { draftDocument } from "../scenario/json/fixtures.ts";
import { childAnswer, draftBytes, makeDraftRoot, runChildWriters, sha256 } from "./fixtures.ts";

/**
 * Concurrency and retention (lifecycle #40 Q2/Q9 items 1-3; ticket #60).
 *
 * The writers here are **separate OS processes** (review round 0 defect
 * [concurrency-nominal]: `Promise.all` around a synchronous write is a serial
 * test). Two invariants are what a reader can rely on no matter who wins:
 *
 * - two sessions of one incident never share a `current` path;
 * - inside one session the current file is one complete document whose sha is one
 *   the writers actually produced, every archive hashes to the sha in its name,
 *   and no staging fragment survives.
 */
const INCIDENT = "pi-workflow-simulator#60";

function bytesFor(title: string): Uint8Array {
  return draftBytes(draftDocument({ meta: { family: "workflow-closeout", name: "lost-verdict", title } }));
}

test("two sessions of one incident keep separate currents under concurrent processes", async () => {
  const fixture = makeDraftRoot();
  try {
    const a = { incident: INCIDENT, session: "session-a", name: "lost-verdict" };
    const b = { incident: INCIDENT, session: "session-b", name: "lost-verdict" };
    const bytesA = bytesFor("session a");
    const bytesB = bytesFor("session b");

    const results = await runChildWriters(fixture, [
      { ...a, bytes: bytesA },
      { ...b, bytes: bytesB },
    ]);
    for (const result of results) {
      assert.equal(result.code, 0, `a child writer failed: ${result.stderr}`);
      assert.equal(childAnswer(result).ok, true);
    }
    assert.notEqual(childAnswer(results[0] ?? { code: null, stdout: "", stderr: "" }).sha256, childAnswer(results[1] ?? { code: null, stdout: "", stderr: "" }).sha256);

    const readA = readDraftScenario({ draftsRoot: fixture.draftsRoot, ...a });
    const readB = readDraftScenario({ draftsRoot: fixture.draftsRoot, ...b });
    assert.equal(readA.ok ? readA.file.sha256 : "", sha256(bytesA), "session a keeps its own current");
    assert.equal(readB.ok ? readB.file.sha256 : "", sha256(bytesB), "session b keeps its own current");
    assert.deepEqual(readdirSync(join(fixture.draftsRoot, INCIDENT)).sort(), ["session-a", "session-b"]);
  } finally {
    fixture.dispose();
  }
});

test("concurrent processes writing one session leave one complete current and a consistent archive", async () => {
  const fixture = makeDraftRoot();
  try {
    const location = { draftsRoot: fixture.draftsRoot, incident: INCIDENT, session: "shared", name: "lost-verdict" };
    const versions = ["v1", "v2", "v3", "v4"].map(bytesFor);
    const shas = versions.map(sha256);

    const results = await runChildWriters(
      fixture,
      versions.map((bytes) => ({ incident: INCIDENT, session: "shared", name: "lost-verdict", bytes })),
    );
    for (const result of results) {
      assert.equal(result.code, 0, `a child writer failed: ${result.stderr}`);
      const answer = childAnswer(result);
      assert.equal(answer.ok, true);
      assert.ok(shas.includes(answer.sha256 ?? ""), "every child reports a sha it actually wrote");
    }

    const paths = resolveDraftLocation(location);
    assert.equal(paths.ok, true);
    if (!paths.ok) return;
    const currentBytes = readFileSync(paths.value.currentPath);
    assert.doesNotThrow(() => JSON.parse(currentBytes.toString("utf8")), "a reader never sees a half-written document");
    assert.ok(shas.includes(sha256(currentBytes)), "current is one of the written versions, never a mixture");

    const archive = readdirSync(paths.value.revisionsDir).sort();
    assert.ok(archive.length >= 1, "at least one previous version was archived");
    assert.ok(archive.length <= versions.length - 1, "and no more archives than previous versions exist");
    for (const name of archive) {
      const sha = name.slice("lost-verdict.".length, "lost-verdict.".length + 64);
      assert.ok(shas.includes(sha), `${name} names a version that was really written`);
      assert.equal(sha256(readFileSync(join(paths.value.revisionsDir, name))), sha, `${name} must hash to its own name`);
    }
    // The whole chain stays readable through the public reader, not just on disk.
    for (const name of archive) {
      const sha = name.slice("lost-verdict.".length, "lost-verdict.".length + 64);
      const read = readDraftRevision(location, sha);
      assert.equal(read.ok, true);
      assert.equal(read.ok ? read.file.sha256 : "", sha);
    }
    assert.equal(readdirSync(paths.value.sessionDir).filter((name) => name.endsWith(".tmp")).length, 0, "no staging fragment survives");
  } finally {
    fixture.dispose();
  }
});

test("an in-process write after concurrent processes still sees a consistent current", async () => {
  const fixture = makeDraftRoot();
  try {
    const location = { draftsRoot: fixture.draftsRoot, incident: INCIDENT, session: "after-race", name: "lost-verdict" };
    const versions = ["r1", "r2", "r3"].map(bytesFor);
    const results = await runChildWriters(
      fixture,
      versions.map((bytes) => ({ incident: INCIDENT, session: "after-race", name: "lost-verdict", bytes })),
    );
    for (const result of results) assert.equal(result.code, 0, result.stderr);

    const settled = readDraftScenario(location);
    assert.equal(settled.ok, true);
    const next = bytesFor("after the race");
    const written = writeDraftScenario(location, next);
    assert.equal(written.ok, true);
    if (!written.ok) return;
    assert.equal(written.receipt.previousSha256, settled.ok ? settled.file.sha256 : "", "the receipt names the version the writers left behind");
    assert.equal(sha256(readFileSync(written.receipt.path)), sha256(next));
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
