import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadJsonScenario } from "../../src/scenario/json/index.ts";
import { draftRevisionPath, readDraftRevision, readDraftScenario, resolveDraftLocation, writeDraftScenario } from "../../src/drafts/index.ts";
import { draftDocument } from "../scenario/json/fixtures.ts";
import { draftBytes, makeDraftRoot, sha256 } from "./fixtures.ts";

/**
 * The draft writer (lifecycle #40 section 2, "写入 helper 事务边界"; ticket #60).
 *
 * The helper owns four things and nothing else: the directory layout, the atomic
 * replace, the content-sha revision archive, and the escape refusals. It never
 * judges a draft - a document that does not parse is still an author's draft, and
 * `validate` is where that judgement lives.
 */
const LOCATION = { incident: "pi-workflow-simulator#60", session: "20260101T000000000Z-0a0a0a0a", name: "lost-verdict" };

function pathsOf(root: string, name = LOCATION.name) {
  const resolved = resolveDraftLocation({ ...LOCATION, draftsRoot: root, name });
  assert.equal(resolved.ok, true, "the fixture location must be well formed");
  if (!resolved.ok) throw new Error("unreachable");
  return resolved.value;
}

function revisionFiles(sessionDir: string): string[] {
  const dir = join(sessionDir, "revisions");
  try {
    return readdirSync(dir).sort();
  } catch {
    return [];
  }
}

test("a first write creates the session draft and reports the bytes it wrote", () => {
  const fixture = makeDraftRoot();
  try {
    const paths = pathsOf(fixture.draftsRoot);
    const bytes = draftBytes(draftDocument());
    const first = writeDraftScenario({ draftsRoot: fixture.draftsRoot, ...LOCATION }, bytes);
    assert.equal(first.ok, true);
    if (!first.ok) return;
    assert.equal(first.receipt.mode, "created");
    assert.equal(first.receipt.path, paths.currentPath);
    assert.equal(first.receipt.sha256, sha256(bytes));
    assert.equal(first.receipt.previousSha256, null);
    assert.equal(first.receipt.revisionPath, null, "nothing to archive on the first write");
    assert.equal(sha256(readFileSync(paths.currentPath)), first.receipt.sha256, "the reported digest is the file's digest");
    assert.deepEqual(revisionFiles(paths.sessionDir), []);
    assert.equal(readdirSync(paths.sessionDir).filter((name) => name.endsWith(".tmp")).length, 0, "no staging fragment survives a completed write");
  } finally {
    fixture.dispose();
  }
});

test("writing the same bytes again is a no-op: same sha, same mtime, no new revision", () => {
  const fixture = makeDraftRoot();
  try {
    const paths = pathsOf(fixture.draftsRoot);
    const bytes = draftBytes(draftDocument());
    const first = writeDraftScenario({ draftsRoot: fixture.draftsRoot, ...LOCATION }, bytes);
    assert.equal(first.ok, true);
    const before = statSync(paths.currentPath);

    const again = writeDraftScenario({ draftsRoot: fixture.draftsRoot, ...LOCATION }, draftBytes(draftDocument()));
    assert.equal(again.ok, true);
    if (!again.ok) return;
    assert.equal(again.receipt.mode, "unchanged");
    assert.equal(again.receipt.sha256, first.ok ? first.receipt.sha256 : "");
    assert.equal(again.receipt.revisionPath, null);
    const after = statSync(paths.currentPath);
    assert.equal(after.mtimeMs, before.mtimeMs, "an identical write must not even touch the file");
    assert.equal(after.ino, before.ino, "an identical write must not replace the inode");
    assert.deepEqual(revisionFiles(paths.sessionDir), [], "a no-op archives nothing");
  } finally {
    fixture.dispose();
  }
});

test("changed bytes archive the exact previous bytes under their own sha", () => {
  const fixture = makeDraftRoot();
  try {
    const paths = pathsOf(fixture.draftsRoot);
    const first = draftBytes(draftDocument());
    const second = draftBytes(draftDocument({ meta: { family: "workflow-closeout", name: "lost-verdict", title: "Second title" } }));

    assert.equal(writeDraftScenario({ draftsRoot: fixture.draftsRoot, ...LOCATION }, first).ok, true);
    const updated = writeDraftScenario({ draftsRoot: fixture.draftsRoot, ...LOCATION }, second);
    assert.equal(updated.ok, true);
    if (!updated.ok) return;

    assert.equal(updated.receipt.mode, "updated");
    assert.equal(updated.receipt.previousSha256, sha256(first));
    const archived = draftRevisionPath(paths, sha256(first));
    assert.equal(archived.ok, true);
    assert.equal(updated.receipt.revisionPath, archived.ok ? archived.value : "");
    assert.deepEqual(readFileSync(archived.ok ? archived.value : ""), Buffer.from(first), "the revision holds the old bytes, byte for byte");
    assert.deepEqual(readFileSync(paths.currentPath), Buffer.from(second));
  } finally {
    fixture.dispose();
  }
});

test("a chain of edits keeps every previous sha and deletes nothing", () => {
  const fixture = makeDraftRoot();
  try {
    const paths = pathsOf(fixture.draftsRoot);
    const versions = ["one", "two", "three", "four"].map((title) =>
      draftBytes(draftDocument({ meta: { family: "workflow-closeout", name: "lost-verdict", title } })),
    );
    for (const bytes of versions) {
      assert.equal(writeDraftScenario({ draftsRoot: fixture.draftsRoot, ...LOCATION }, bytes).ok, true);
    }
    const shas = versions.map(sha256);
    const newest = shas.at(-1) ?? "";
    assert.equal(new Set(shas).size, versions.length, "each title is a distinct byte identity");
    assert.deepEqual(revisionFiles(paths.sessionDir), shas.slice(0, -1).map((sha) => `${LOCATION.name}.${sha}.scenario.json`).sort());
    assert.equal(sha256(readFileSync(paths.currentPath)), newest, "current is the newest write");

    // Retention is a rule, not an accident: every archived name hashes to its own name.
    for (const sha of shas.slice(0, -1)) {
      const read = readDraftRevision({ draftsRoot: fixture.draftsRoot, ...LOCATION }, sha);
      assert.equal(read.ok, true);
      assert.equal(read.ok ? read.file.sha256 : "", sha);
    }
    // Re-writing an already archived version must not overwrite it.
    const again = writeDraftScenario({ draftsRoot: fixture.draftsRoot, ...LOCATION }, versions[0] ?? new Uint8Array());
    assert.equal(again.ok, true);
    assert.equal(again.ok ? again.receipt.mode : "", "updated");
    assert.equal(
      readdirSync(join(paths.sessionDir, "revisions")).length,
      versions.length,
      "the archive holds one file per distinct content, and a re-visit adds no second copy",
    );
  } finally {
    fixture.dispose();
  }
});

test("a leftover staging fragment does not become the current draft", () => {
  const fixture = makeDraftRoot();
  try {
    const paths = pathsOf(fixture.draftsRoot);
    const good = draftBytes(draftDocument());
    assert.equal(writeDraftScenario({ draftsRoot: fixture.draftsRoot, ...LOCATION }, good).ok, true);

    // An interrupted writer leaves a fragment behind; it is not a second current.
    mkdirSync(paths.revisionsDir, { recursive: true });
    const residue = join(paths.sessionDir, `${LOCATION.name}.scenario.json.deadbeef.tmp`);
    writeFileSync(residue, '{"contractVersion":2,"meta":');

    const read = readDraftScenario({ draftsRoot: fixture.draftsRoot, ...LOCATION });
    assert.equal(read.ok, true);
    assert.equal(read.ok ? read.file.sha256 : "", sha256(good), "the interrupted fragment is invisible to readers");

    const next = draftBytes(draftDocument({ args: { wave: "W9" } }));
    const written = writeDraftScenario({ draftsRoot: fixture.draftsRoot, ...LOCATION }, next);
    assert.equal(written.ok, true);
    assert.equal(sha256(readFileSync(paths.currentPath)), sha256(next));
    assert.equal(statSync(residue).isFile(), true, "the writer does not silently delete other authors' fragments");
  } finally {
    fixture.dispose();
  }
});

test("a symlinked current draft is refused and its target is left untouched", () => {
  const fixture = makeDraftRoot();
  try {
    const paths = pathsOf(fixture.draftsRoot);
    const outside = fixture.write("outside/secret.scenario.json", "OUTSIDE");
    mkdirSync(paths.sessionDir, { recursive: true });
    fixture.link(outside, join("scenarios", "drafts", LOCATION.incident, LOCATION.session, `${LOCATION.name}.scenario.json`));

    const written = writeDraftScenario({ draftsRoot: fixture.draftsRoot, ...LOCATION }, draftBytes(draftDocument()));
    assert.equal(written.ok, false);
    assert.equal(written.ok ? "" : written.refusal.code, "symlink-target");
    assert.equal(readFileSync(outside, "utf8"), "OUTSIDE", "writing through a symlink is the escape this refusal exists to stop");
    assert.equal(lstatSync(paths.currentPath).isSymbolicLink(), true);

    const read = readDraftScenario({ draftsRoot: fixture.draftsRoot, ...LOCATION });
    assert.equal(read.ok ? "" : read.refusal.code, "symlink-target", "reading through it is refused for the same reason");
  } finally {
    fixture.dispose();
  }
});

test("a directory where the draft file belongs is a named refusal, not an overwrite", () => {
  const fixture = makeDraftRoot();
  try {
    const paths = pathsOf(fixture.draftsRoot);
    for (const dir of [paths.sessionDir, paths.revisionsDir, paths.currentPath]) mkdirSync(dir, { recursive: true });
    const written = writeDraftScenario({ draftsRoot: fixture.draftsRoot, ...LOCATION }, draftBytes(draftDocument()));
    assert.equal(written.ok ? "" : written.refusal.code, "unexpected-entry");
  } finally {
    fixture.dispose();
  }
});

test("the writer stores bytes it does not judge; the loader is what refuses them", () => {
  const fixture = makeDraftRoot();
  try {
    const paths = pathsOf(fixture.draftsRoot);
    const broken = Buffer.from('{"contractVersion": 2, "meta": {', "utf8");
    const written = writeDraftScenario({ draftsRoot: fixture.draftsRoot, ...LOCATION }, broken);
    assert.equal(written.ok, true, "an author may save an incomplete draft");
    assert.equal(sha256(readFileSync(paths.currentPath)), createHash("sha256").update(broken).digest("hex"));

    const loaded = loadJsonScenario({ path: paths.currentPath });
    assert.equal(loaded.ok, false, "and validate/preflight is where the refusal happens");
    assert.equal(loaded.ok ? "" : loaded.issues[0]?.code, "malformed-json");
  } finally {
    fixture.dispose();
  }
});
