import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { readDraftRevision, readDraftScenario, resolveDraftLocation, writeDraftScenario } from "../../src/drafts/index.ts";
import { draftDocument } from "../scenario/json/fixtures.ts";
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

/**
 * The two outcomes one concurrent child writer may produce (pi-workflow-simulator#70
 * instance 2).
 *
 * The gate observed a child exiting 3 under load, and "retry until green" is not an
 * answer: exit 3 is a *named refusal*, and the test has to say which one it is. It is
 * one, exactly: a writer that loses the archive-creation race reads a rival's archive
 * while it is still being written (`open wx` creates the file, `writeFileSync` fills
 * it), sees the empty digest `e3b0c44...`, and refuses instead of overwriting evidence.
 * That is a legal loss, not a crash - and every other nonzero exit, every other code
 * and every other message stays a hard failure.
 *
 * The distinction is pinned by `classifyChildWriter` and by a negative-control test, so
 * tolerating the legal loser cannot turn into tolerating failures in general.
 */
const LOST_ARCHIVE_RACE = /^the archive .+ holds [0-9a-f]{64}, but its name claims [0-9a-f]{64}; refusing to overwrite evidence$/u;

type ChildWriterOutcome =
  | { readonly kind: "wrote"; readonly sha256: string }
  | { readonly kind: "lost-archive-race"; readonly message: string }
  | { readonly kind: "failure"; readonly detail: string };

/** Names one child's outcome. Anything it cannot name is a failure, never a pass. */
function classifyChildWriter(result: ChildWriterResult): ChildWriterOutcome {
  const answer = ((): ReturnType<typeof childAnswer> | null => {
    try {
      return childAnswer(result);
    } catch {
      return null;
    }
  })();
  if (answer === null) return { kind: "failure", detail: `unparseable stdout (exit ${String(result.code)}): ${result.stdout} ${result.stderr}` };
  if (answer.ok) {
    if (result.code !== 0) return { kind: "failure", detail: `reported ok but exited ${String(result.code)}` };
    if (typeof answer.sha256 !== "string") return { kind: "failure", detail: "reported ok without a sha256" };
    return { kind: "wrote", sha256: answer.sha256 };
  }
  if (result.code !== 3) return { kind: "failure", detail: `refused (${String(answer.code)}) but exited ${String(result.code)}, not 3` };
  if (answer.code !== "revision-conflict" || !LOST_ARCHIVE_RACE.test(answer.message ?? "")) {
    return { kind: "failure", detail: `unnamed refusal ${String(answer.code)}: ${answer.message ?? "(no message)"}` };
  }
  return { kind: "lost-archive-race", message: answer.message ?? "" };
}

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
      const outcome = classifyChildWriter(result);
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

    const results = await runChildWriters(
      fixture,
      versions.map((bytes) => ({ incident: INCIDENT, session: "shared", name: "lost-verdict", bytes })),
    );
    // One session, four processes, one archive directory: a child may lose the
    // archive-creation race and be *named* refused for it (#70 instance 2). The
    // invariant is not "every child exits 0" - that assertion was the flake - it is
    // "every child is one of exactly two named outcomes, and the losers changed nothing".
    const outcomes = results.map(classifyChildWriter);
    for (const outcome of outcomes) {
      assert.notEqual(outcome.kind, "failure", `a child writer failed in an unnamed way: ${JSON.stringify(outcome)}`);
    }
    const writers = outcomes.filter((outcome) => outcome.kind === "wrote");
    assert.ok(writers.length >= 1, "at least one concurrent writer must have won: " + JSON.stringify(outcomes));
    for (const writer of writers) {
      assert.ok(writer.kind === "wrote" && shas.includes(writer.sha256), "every winning child reports a sha it actually wrote");
    }
    for (const outcome of outcomes) {
      if (outcome.kind === "lost-archive-race") {
        assert.match(outcome.message, LOST_ARCHIVE_RACE, "a legal loss names the archive it refused to overwrite");
      }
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
    // Same rule as above: a named archive-race loss is legal here too, a crash is not.
    for (const outcome of results.map(classifyChildWriter)) {
      assert.notEqual(outcome.kind, "failure", `a child writer failed in an unnamed way: ${JSON.stringify(outcome)}`);
    }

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
test("the child-writer classifier names the legal loser and refuses to name anything else", () => {
  // Teeth for the relaxation above (pi-workflow-simulator#70): the test now tolerates
  // one outcome, so the tolerance itself has to be measured. Every case below is a
  // synthetic child answer - no processes, no race - which is what makes this a
  // deterministic guard instead of a second flaky observation.
  const sha = "b".repeat(64);
  const archiveSha = "a".repeat(64);
  const lostRace = `the archive /abs/revisions/lost-verdict.${archiveSha}.scenario.json holds ${"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"}, but its name claims ${archiveSha}; refusing to overwrite evidence`;
  const cases: readonly (readonly [string, ChildWriterResult, ChildWriterOutcome["kind"]])[] = [
    ["a winner", { code: 0, stdout: JSON.stringify({ ok: true, mode: "updated", sha256: sha }), stderr: "" }, "wrote"],
    ["the legal archive-race loser", { code: 3, stdout: JSON.stringify({ ok: false, code: "revision-conflict", message: lostRace }), stderr: "" }, "lost-archive-race"],
    ["a lookalike archive message without digests", { code: 3, stdout: JSON.stringify({ ok: false, code: "revision-conflict", message: "the archive /abs/x holds 1, but its name claims 2; refusing to overwrite evidence" }), stderr: "" }, "failure"],
    ["an io-failure refusal", { code: 3, stdout: JSON.stringify({ ok: false, code: "io-failure", message: "cannot stage /abs/x: EACCES" }), stderr: "" }, "failure"],
    ["the current-draft read-back refusal", { code: 3, stdout: JSON.stringify({ ok: false, code: "revision-conflict", message: "the current draft /abs/x holds " + sha + ", not the " + archiveSha + " that was written" }), stderr: "" }, "failure"],
    ["a crash with an ok payload", { code: 1, stdout: JSON.stringify({ ok: true, sha256: sha }), stderr: "" }, "failure"],
    ["ok reported with a nonzero exit", { code: 3, stdout: JSON.stringify({ ok: true, sha256: sha }), stderr: "" }, "failure"],
    ["a refusal reported with exit 0", { code: 0, stdout: JSON.stringify({ ok: false, code: "revision-conflict", message: lostRace }), stderr: "" }, "failure"],
    ["an unparseable child", { code: 3, stdout: "boom", stderr: "at somewhere" }, "failure"],
    ["a refusal with no message", { code: 3, stdout: JSON.stringify({ ok: false, code: "revision-conflict" }), stderr: "" }, "failure"],
  ];
  for (const [label, result, expected] of cases) {
    assert.equal(classifyChildWriter(result).kind, expected, label);
  }
  // The named loser is exactly the empty-bytes archive: the digest in the sample above
  // is sha256(""), which is what a reader sees between `open wx` and the write.
  assert.equal(sha256(new Uint8Array()), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
});
