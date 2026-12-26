import test from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import {
  DRAFT_TEMP_SUFFIX,
  DRAFTS_REVISIONS_DIR,
  classifyDraftSegment,
  containedPath,
  draftRevisionPath,
  ensureDraftDirectories,
  resolveDraftLocation,
  resolveDraftsRoot,
  stagingPathFor,
} from "../../src/drafts/index.ts";
import { makeDraftRoot } from "./fixtures.ts";

/**
 * The draft layout and its escapes (lifecycle #40 section 2; ticket #60 comment 9583).
 *
 * `scenarios/drafts/<incident>/<session>/<name>.scenario.json` is the one place a
 * draft path is spelled. Every hostile spelling - traversal, absolute path,
 * separator, symlinked root/incident/session - is a *named* refusal here, because
 * the writer downstream is only allowed to run on a path this module derived.
 */
const LOCATION = { incident: "pi-workflow-simulator#60", session: "20260101T000000000Z-0a0a0a0a", name: "lost-verdict" };

function codeOf(result: { readonly ok: boolean; readonly refusal?: { readonly code: string } }): string {
  assert.equal(result.ok, false, "expected a refusal");
  assert.ok(result.refusal, "a refused result carries a refusal");
  return result.refusal.code;
}

test("the drafts root must be an absolute directory that is not a symlink", () => {
  const fixture = makeDraftRoot();
  try {
    assert.equal(codeOf(resolveDraftsRoot("scenarios/drafts")), "invalid-root");
    assert.equal(codeOf(resolveDraftsRoot("")), "invalid-root");
    assert.equal(codeOf(resolveDraftsRoot(undefined)), "invalid-root");

    const real = resolveDraftsRoot(fixture.draftsRoot);
    assert.equal(real.ok, true);
    assert.equal(real.ok ? real.value : null, fixture.draftsRoot, "an absolute root is taken as given, not re-realpathed silently");

    // A symlinked root would make every derived path a path the layout did not derive.
    const linked = fixture.link(fixture.root, "linked-drafts");
    assert.equal(codeOf(resolveDraftsRoot(linked)), "symlink-target");
    // A file where the root should be is not a drafts tree either.
    const file = fixture.write("not-a-dir", "x");
    assert.equal(codeOf(resolveDraftsRoot(file)), "unexpected-entry");
  } finally {
    fixture.dispose();
  }
});

test("traversal, absolute paths and separators are refused before any join", () => {
  for (const hostile of ["..", ".", "../etc", "/etc/passwd", "a/b", "a\\b", "a\u0000b"]) {
    assert.equal(codeOf(classifyDraftSegment(hostile, "name")), "path-escape", `${JSON.stringify(hostile)} must not be a segment`);
  }
  for (const malformed of ["", " ", "-leading-dash", "trailing.", "x".repeat(129), 42, null, {}]) {
    assert.equal(codeOf(classifyDraftSegment(malformed, "name")), "invalid-segment", `${JSON.stringify(malformed)} is not a name`);
  }
  // The refusal names the field it refused, so a caller learns which argument is wrong.
  const refusal = classifyDraftSegment("..", "session");
  assert.equal(refusal.ok, false);
  assert.match(refusal.ok ? "" : refusal.refusal.message, /session/u);

  for (const accepted of ["pi-workflow-simulator#60", "20260101T000000000Z-0a0a0a0a", "lost-verdict", "r14.governed-lane"]) {
    const result = classifyDraftSegment(accepted, "name");
    assert.equal(result.ok, true, `${accepted} is a legal slug`);
  }
});

test("the containment rule is the second layer and is exercised on hostile input directly", () => {
  const root = "/mnt/tmp/pws-tests/root/scenarios/drafts";
  assert.equal(containedPath(root, ["incident", "session"]).ok, true);
  assert.equal(codeOf(containedPath(root, ["..", "..", "etc"])), "path-escape");
  assert.equal(codeOf(containedPath(root, ["/etc/passwd"])), "path-escape");
  assert.equal(codeOf(containedPath(root, ["incident", "..", ".."])), "path-escape", "a trailing traversal escapes too");
  const inside = containedPath(root, ["incident"]);
  assert.equal(inside.ok ? inside.value : "", join(root, "incident"));
});

test("the location derives session, revisions and current exactly once", () => {
  const fixture = makeDraftRoot();
  try {
    const paths = resolveDraftLocation({ draftsRoot: fixture.draftsRoot, ...LOCATION });
    assert.equal(paths.ok, true);
    if (!paths.ok) return;
    const sessionDir = join(fixture.draftsRoot, LOCATION.incident, LOCATION.session);
    assert.equal(paths.value.sessionDir, sessionDir);
    assert.equal(paths.value.incidentDir, join(fixture.draftsRoot, LOCATION.incident));
    assert.equal(paths.value.revisionsDir, join(sessionDir, DRAFTS_REVISIONS_DIR));
    assert.equal(paths.value.currentPath, join(sessionDir, `${LOCATION.name}.scenario.json`));

    const revision = draftRevisionPath(paths.value, "a".repeat(64));
    assert.equal(revision.ok, true);
    assert.equal(revision.ok ? revision.value : "", join(sessionDir, DRAFTS_REVISIONS_DIR, `${LOCATION.name}.${"a".repeat(64)}.scenario.json`));
    // A checksum is a lowercase hex digest, never a path component with a say of its own.
    for (const bad of ["..", "A".repeat(64), "a".repeat(63), "a".repeat(64) + "/x", 7]) {
      assert.equal(codeOf(draftRevisionPath(paths.value, bad)), "invalid-segment", `${JSON.stringify(bad)} is not a revision key`);
    }
  } finally {
    fixture.dispose();
  }
});

test("a symlinked incident or session directory is refused instead of followed", () => {
  const fixture = makeDraftRoot();
  try {
    const outsideIncident = fixture.write("elsewhere/incident-marker.txt", "outside");
    fixture.link(join(outsideIncident, ".."), join("scenarios", "drafts", LOCATION.incident));
    const viaIncident = resolveDraftLocation({ draftsRoot: fixture.draftsRoot, ...LOCATION });
    assert.equal(codeOf(viaIncident), "symlink-target");

    const clean = { ...LOCATION, incident: "clean-incident" };
    const outsideSession = fixture.write("elsewhere/session-marker.txt", "outside");
    fixture.link(join(outsideSession, ".."), join("scenarios", "drafts", clean.incident, clean.session));
    const viaSession = resolveDraftLocation({ draftsRoot: fixture.draftsRoot, ...clean });
    assert.equal(codeOf(viaSession), "symlink-target");
  } finally {
    fixture.dispose();
  }
});

test("directory creation never descends through a symlink and refuses a file in the way", () => {
  const fixture = makeDraftRoot();
  try {
    const ok = resolveDraftLocation({ draftsRoot: fixture.draftsRoot, ...LOCATION });
    assert.equal(ok.ok, true);
    if (!ok.ok) return;
    const made = ensureDraftDirectories(ok.value);
    assert.equal(made.ok, true, "the first write creates incident, session and revisions");

    const blocked = { ...LOCATION, incident: "blocked-incident" };
    fixture.write(join("scenarios", "drafts", blocked.incident), "not a directory");
    assert.equal(codeOf(resolveDraftLocation({ draftsRoot: fixture.draftsRoot, ...blocked })), "unexpected-entry");

    // The revisions directory is not inspected by the layout (it is created, not
    // derived from user input), so the refusal has to come from the creation step.
    const nested = resolveDraftLocation({ draftsRoot: fixture.draftsRoot, ...LOCATION, session: "revisions-blocker" });
    assert.equal(nested.ok, true);
    if (!nested.ok) return;
    fixture.write(join("scenarios", "drafts", LOCATION.incident, "revisions-blocker", "revisions"), "not a directory");
    assert.equal(codeOf(ensureDraftDirectories(nested.value)), "unexpected-entry");
  } finally {
    fixture.dispose();
  }
});

test("the temp suffix is a fragment of the same directory, never a second current", () => {
  const fixture = makeDraftRoot();
  try {
    const paths = resolveDraftLocation({ draftsRoot: fixture.draftsRoot, ...LOCATION });
    assert.equal(paths.ok, true);
    if (!paths.ok) return;
    assert.equal(DRAFT_TEMP_SUFFIX, ".tmp");
    assert.equal(paths.value.currentPath.endsWith(`${LOCATION.name}.scenario.json`), true);
    // Both staging names live next to the file they replace, so one rename is atomic.
    assert.equal(paths.value.revisionsDir.startsWith(`${paths.value.sessionDir}/`), true);
    const staged = stagingPathFor(paths.value.currentPath, "0a1b2c3d4e5f");
    assert.equal(staged, `${paths.value.currentPath}.0a1b2c3d4e5f.tmp`, "the fragment is a sibling of the file it replaces");
    assert.equal(dirname(staged), paths.value.sessionDir, "so the final rename stays inside one directory");
  } finally {
    fixture.dispose();
  }
});
