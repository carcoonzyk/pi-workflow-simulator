import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { NODE_FS_IO, readDraftRevision, readDraftScenario, resolveDraftLocation, writeDraftScenario, type DraftIo } from "../../src/drafts/index.ts";
import { draftDocument } from "../scenario/json/fixtures.ts";
import { readChildWrite, watchWhileWriting, type ChildWriterOutcome } from "./concurrency-helpers.ts";
import { childAnswer, draftBytes, makeDraftRoot, runChildWriters, sha256, type ChildWriterResult } from "./fixtures.ts";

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
    // Two sessions of one incident have separate `current` and `revisions` paths, so
    // there is nothing to lose a race against: every child must report a write.
    for (const result of results) {
      const outcome = readChildWrite(result, [sha256(bytesA), sha256(bytesB)]);
      assert.equal(outcome.kind, "wrote", `a child writer did not write: ${JSON.stringify(outcome)}`);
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

    const writing = runChildWriters(
      fixture,
      versions.map((bytes) => ({ incident: INCIDENT, session: "shared", name: "lost-verdict", bytes })),
    );
    // #72: a reader samples the tree while the writers are alive; every sample must be
    // a complete known version, and every visible archive must hash to its own name.
    const observed = await watchWhileWriting(location, shas, writing);
    const results = await writing;

    // #72 tightens #70's tolerance to zero: the archive publishes complete bytes with
    // an atomic no-clobber link, so losing that race means reading a complete archive
    // and verifying it - a write, not a `revision-conflict`.
    const outcomes = results.map((result) => readChildWrite(result, shas));
    for (const outcome of outcomes) {
      assert.equal(outcome.kind, "wrote", `a concurrent writer did not write: ${JSON.stringify(outcome)}`);
    }
    const writers = outcomes.filter((outcome) => outcome.kind === "wrote");
    assert.ok(writers.length >= 1, "at least one concurrent writer must have won: " + JSON.stringify(outcomes));
    assert.equal(observed.failures.length, 0, `a concurrent reader observed ${String(observed.failures.length)} violation(s): ${observed.failures.slice(0, 5).join(" | ")}`);
    assert.ok(observed.samples >= 1, "the reader loop must sample the tree while the writers run");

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

test("writers racing to archive the same previous bytes all verify one complete archive", async () => {
  const fixture = makeDraftRoot();
  try {
    const location = { draftsRoot: fixture.draftsRoot, incident: INCIDENT, session: "same-archive", name: "lost-verdict" };
    const base = bytesFor("base");
    assert.equal(writeDraftScenario(location, base).ok, true);
    // Six writers start from one existing version: whichever of them read `base` as
    // current race to archive exactly the same sha. #72's invariant 3 is that exactly
    // one publishes it and the others read the complete archive and verify it - no
    // `revision-conflict`, no empty-archive observation.
    const contenders = ["a", "b", "c", "d", "e", "f"].map((label) => bytesFor(`contender ${label}`));
    const shas = [sha256(base), ...contenders.map(sha256)];
    const writing = runChildWriters(
      fixture,
      contenders.map((bytes) => ({ incident: INCIDENT, session: "same-archive", name: "lost-verdict", bytes })),
    );
    const observed = await watchWhileWriting(location, shas, writing);
    const results = await writing;
    for (const outcome of results.map((result) => readChildWrite(result, shas))) {
      assert.equal(outcome.kind, "wrote", `a writer racing on one archive did not write: ${JSON.stringify(outcome)}`);
    }
    assert.equal(observed.failures.length, 0, `a concurrent reader observed ${String(observed.failures.length)} violation(s): ${observed.failures.slice(0, 5).join(" | ")}`);

    const paths = resolveDraftLocation(location);
    assert.equal(paths.ok, true);
    if (!paths.ok) return;
    const baseArchive = `lost-verdict.${sha256(base)}.scenario.json`;
    const archives = readdirSync(paths.value.revisionsDir).filter((name) => !name.endsWith(".tmp"));
    assert.ok(archives.includes(baseArchive), "the shared previous version is archived under its own sha");
    for (const name of archives) {
      assert.equal(sha256(readFileSync(join(paths.value.revisionsDir, name))), name.slice("lost-verdict.".length, "lost-verdict.".length + 64), `${name} must hash to its own name`);
    }
    const raced = readDraftRevision(location, sha256(base));
    assert.equal(raced.ok, true);
    assert.equal(raced.ok ? raced.file.sha256 : "", sha256(base), "the shared archive reads back and verifies");
  } finally {
    fixture.dispose();
  }
});

test("an in-process write after concurrent processes still sees a consistent current", async () => {
  const fixture = makeDraftRoot();
  try {
    const location = { draftsRoot: fixture.draftsRoot, incident: INCIDENT, session: "after-race", name: "lost-verdict" };
    const versions = ["r1", "r2", "r3"].map(bytesFor);
    const writing = runChildWriters(
      fixture,
      versions.map((bytes) => ({ incident: INCIDENT, session: "after-race", name: "lost-verdict", bytes })),
    );
    const shas = versions.map(sha256);
    const observed = await watchWhileWriting(location, shas, writing);
    const results = await writing;
    // Same rule as above: every child wrote, and no reader sampled a half document.
    for (const outcome of results.map((result) => readChildWrite(result, shas))) {
      assert.equal(outcome.kind, "wrote", `a child writer did not write: ${JSON.stringify(outcome)}`);
    }
    assert.equal(observed.failures.length, 0, `a concurrent reader observed ${String(observed.failures.length)} violation(s): ${observed.failures.slice(0, 5).join(" | ")}`);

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
test("the child-writer reader rejects every outcome but a real write", () => {
  // Teeth for the tightened rule (pi-workflow-simulator#72): #70 tolerated a child
  // refused with `revision-conflict`, so the acceptance predicate must now reject the
  // exact answer that used to be legal - and every lookalike. Synthetic answers only:
  // no processes, no race, which is what makes this a deterministic control.
  const sha = "b".repeat(64);
  const archiveSha = "a".repeat(64);
  const lostRace = `the archive /abs/revisions/lost-verdict.${archiveSha}.scenario.json holds ${"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"}, but its name claims ${archiveSha}; refusing to overwrite evidence`;
  const cases: readonly (readonly [string, ChildWriterResult, readonly string[], ChildWriterOutcome["kind"]])[] = [
    ["a winner", { code: 0, stdout: JSON.stringify({ ok: true, mode: "updated", sha256: sha }), stderr: "" }, [sha], "wrote"],
    ["the #70 legal loser, no longer tolerated", { code: 3, stdout: JSON.stringify({ ok: false, code: "revision-conflict", message: lostRace }), stderr: "" }, [sha], "failure"],
    ["a crash with an ok payload", { code: 1, stdout: JSON.stringify({ ok: true, sha256: sha }), stderr: "" }, [sha], "failure"],
    ["ok reported with a nonzero exit", { code: 3, stdout: JSON.stringify({ ok: true, sha256: sha }), stderr: "" }, [sha], "failure"],
    ["a refusal reported with exit 0", { code: 0, stdout: JSON.stringify({ ok: false, code: "revision-conflict", message: lostRace }), stderr: "" }, [sha], "failure"],
    ["an unparseable child", { code: 0, stdout: "boom", stderr: "at somewhere" }, [sha], "failure"],
    ["a winner reporting a sha nobody wrote", { code: 0, stdout: JSON.stringify({ ok: true, sha256: archiveSha }), stderr: "" }, [sha], "failure"],
    ["a winner with no sha", { code: 0, stdout: JSON.stringify({ ok: true }), stderr: "" }, [sha], "failure"],
  ];
  for (const [label, result, written, expected] of cases) {
    assert.equal(readChildWrite(result, written).kind, expected, label);
  }
});

test("a writer whose current is replaced before its verification retries and archives both versions", () => {
  const fixture = makeDraftRoot();
  try {
    const location = { draftsRoot: fixture.draftsRoot, incident: INCIDENT, session: "retry-once", name: "lost-verdict" };
    const base = bytesFor("base");
    const paths = resolveDraftLocation(location);
    assert.equal(writeDraftScenario(location, base).ok, true); assert.equal(paths.ok, true);
    if (!paths.ok) return;
    const rival = bytesFor("rival");
    const staged = join(paths.value.sessionDir, "rival.staged");
    writeFileSync(staged, rival);
    let replaced = 0;
    const io: DraftIo = {
      ...NODE_FS_IO,
      rename(from, to) {
        NODE_FS_IO.rename(from, to);
        if (to === paths.value.currentPath && replaced === 0) {
          replaced += 1;
          NODE_FS_IO.rename(staged, to); // a rival's atomic publication wins before this writer verifies
        }
      },
    };
    const mine = bytesFor("mine");
    const written = writeDraftScenario(location, mine, io);
    assert.equal(written.ok, true, written.ok ? "" : `the writer refused after a replaced current: ${written.refusal.code}: ${written.refusal.message}`);
    if (!written.ok) return;
    assert.equal(written.receipt.sha256, sha256(mine), "the receipt reports the bytes this write published");
    assert.equal(written.receipt.previousSha256, sha256(rival), "and the version its retry replaced");
    assert.equal(sha256(readFileSync(paths.value.currentPath)), sha256(mine), "current holds the retried write");
    for (const bytes of [base, rival]) assert.equal(readDraftRevision(location, sha256(bytes)).ok, true, `the ${sha256(bytes).slice(0, 8)} version is archived, not lost`);
    assert.equal(readdirSync(paths.value.sessionDir).filter((name) => name.endsWith(".tmp")).length, 0, "no staging fragment survives the retry");
  } finally {
    fixture.dispose();
  }
});

test("a writer whose current keeps being replaced stops with io-failure after bounded retries", () => {
  const fixture = makeDraftRoot();
  try {
    const location = { draftsRoot: fixture.draftsRoot, incident: INCIDENT, session: "retry-exhausted", name: "lost-verdict" };
    const paths = resolveDraftLocation(location); assert.equal(paths.ok, true);
    if (!paths.ok) return;
    let publications = 0;
    const io: DraftIo = {
      ...NODE_FS_IO,
      rename(from, to) {
        NODE_FS_IO.rename(from, to);
        if (to !== paths.value.currentPath) return;
        publications += 1;
        if (publications > 100) throw new Error("unbounded retry: the writer kept publishing past 100 attempts");
        const rival = `${to}.rival-${publications}.tmp`;
        writeFileSync(rival, bytesFor(`rival ${publications}`));
        NODE_FS_IO.rename(rival, to);
      },
    };
    const written = writeDraftScenario(location, bytesFor("mine"), io);
    assert.equal(written.ok, false, "a writer that never wins its verification must not report success");
    assert.equal(written.ok ? "" : written.refusal.code, "io-failure", "exhausted retries are the named io-failure, never revision-conflict");
    assert.ok(publications >= 2, `the writer must retry after a replaced current, saw ${publications} publication(s)`);
    assert.ok(publications <= 8, `the retry must be bounded to at most 8 publications, saw ${publications}`);
    assert.equal(readdirSync(paths.value.sessionDir).filter((name) => name.endsWith(".tmp")).length, 0, "no staging fragment survives exhaustion");
  } finally {
    fixture.dispose();
  }
});
