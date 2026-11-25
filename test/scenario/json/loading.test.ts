import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { loadJsonScenario } from "../../../src/scenario/json/index.ts";
import type { ValidationIssue } from "../../../src/scenario/json/index.ts";
import { DRAFT_RELATIVE, draftDocument, json, makeJsonScenarioFixture } from "./fixtures.ts";

/**
 * Byte-level loading (lane A1, pi-workflow-simulator#51; contract #38 section 3,
 * identity #42 section 2).
 *
 * The loader is the only place a scenario's bytes are read. Everything below
 * asserts a *refusal* the design names: comments, trailing commas, BOM, invalid
 * UTF-8, duplicate keys, unsafe integer literals and malformed JSON. Offsets are
 * UTF-16 code units because jsonc-parser reports offsets into the decoded string,
 * not into the byte buffer.
 */
function issuesFor(path: string): readonly ValidationIssue[] {
  const result = loadJsonScenario({ path });
  assert.equal(result.ok, false, `expected a refusal for ${path}`);
  return result.ok ? [] : result.issues;
}

function codes(issues: readonly ValidationIssue[]): readonly string[] {
  return issues.map((issue) => issue.code);
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

test("a draft loads as one byte snapshot with the five-part identity", () => {
  const fixture = makeJsonScenarioFixture();
  try {
    const text = json(draftDocument());
    const path = fixture.write(DRAFT_RELATIVE, text);
    const result = loadJsonScenario({ path });
    assert.equal(result.ok, true, result.ok ? "" : JSON.stringify(result.issues));
    if (!result.ok) return;
    assert.deepEqual(result.scenario.identity, {
      path,
      contractVersion: 2,
      sha256: sha256(new TextEncoder().encode(text)),
      sourceKind: "draft",
      reference: "workflow-closeout/lost-verdict",
    });
    assert.deepEqual([...result.scenario.bytes], [...new TextEncoder().encode(text)], "the snapshot is exactly the bytes on disk");
    assert.equal(result.scenario.document.meta.name, "lost-verdict");
  } finally {
    fixture.dispose();
  }
});

test("the same path is re-read on the next load, so changed bytes take effect immediately", () => {
  const fixture = makeJsonScenarioFixture();
  try {
    const path = fixture.write(DRAFT_RELATIVE, json(draftDocument()));
    const first = loadJsonScenario({ path });
    assert.equal(first.ok, true);
    if (!first.ok) return;

    const changed = draftDocument({
      meta: { family: "workflow-closeout", name: "lost-verdict", title: "Edited title" },
      checks: [{ name: "renamed-check", predicate: "no-failed-call" }],
    });
    fixture.write(DRAFT_RELATIVE, json(changed));
    const second = loadJsonScenario({ path });
    assert.equal(second.ok, true);
    if (!second.ok) return;

    assert.notEqual(second.scenario.identity.sha256, first.scenario.identity.sha256, "a new byte snapshot must produce a new content sha");
    assert.equal(second.scenario.document.meta.title, "Edited title", "the second load sees the new bytes");
    assert.equal(second.scenario.document.checks[0]?.name, "renamed-check");
    assert.equal(second.scenario.identity.reference, first.scenario.identity.reference, "identity reference stays the logical meta reference");
  } finally {
    fixture.dispose();
  }
});

test("a byte-order mark is refused by name before decoding", () => {
  const fixture = makeJsonScenarioFixture();
  try {
    const bytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(json(draftDocument()), "utf8")]);
    const issues = issuesFor(fixture.write(DRAFT_RELATIVE, bytes));
    assert.deepEqual(codes(issues), ["byte-order-mark"]);
    assert.equal(issues[0]?.kind, "encoding");
    assert.equal(issues[0]?.offset, 0);
  } finally {
    fixture.dispose();
  }
});

test("invalid UTF-8 is refused by name instead of being replaced", () => {
  const fixture = makeJsonScenarioFixture();
  try {
    const text = json(draftDocument());
    const bytes = Buffer.concat([Buffer.from(text.slice(0, 10), "utf8"), Buffer.from([0xff, 0xfe]), Buffer.from(text.slice(10), "utf8")]);
    const issues = issuesFor(fixture.write(DRAFT_RELATIVE, bytes));
    assert.deepEqual(codes(issues), ["invalid-utf8"]);
    assert.equal(issues[0]?.kind, "encoding");
  } finally {
    fixture.dispose();
  }
});

test("comments and trailing commas are malformed JSON, with line and column", () => {
  const fixture = makeJsonScenarioFixture();
  try {
    const trailingComma = fixture.write("scenarios/drafts/incident/run-1/trailing.scenario.json", '{\n  "a": 1,\n}\n');
    const commaIssues = issuesFor(trailingComma);
    assert.deepEqual(codes(commaIssues), ["malformed-json"]);
    assert.equal(commaIssues[0]?.kind, "syntax");
    assert.equal(commaIssues[0]?.line, 3);
    assert.equal(commaIssues[0]?.column, 1);

    const comment = fixture.write("scenarios/drafts/incident/run-1/comment.scenario.json", '{"contractVersion": 2 /* nope */}\n');
    const commentIssues = issuesFor(comment);
    assert.deepEqual(codes(commentIssues), ["malformed-json"]);
    assert.equal(commentIssues[0]?.offset, 22);
  } finally {
    fixture.dispose();
  }
});

test("duplicate keys are refused in the same object at any depth", () => {
  const fixture = makeJsonScenarioFixture();
  try {
    const top = fixture.write(
      "scenarios/drafts/incident/run-1/top-dup.scenario.json",
      '{\n  "contractVersion": 2,\n  "contractVersion": 2\n}\n',
    );
    const topIssues = issuesFor(top);
    assert.deepEqual(codes(topIssues), ["duplicate-key"]);
    assert.equal(topIssues[0]?.pointer, "/contractVersion");

    const nested = fixture.write(
      "scenarios/drafts/incident/run-1/nested-dup.scenario.json",
      '{\n  "args": {\n    "wave": "W1",\n    "wave": "W2"\n  }\n}\n',
    );
    const nestedIssues = issuesFor(nested);
    assert.deepEqual(codes(nestedIssues), ["duplicate-key"]);
    assert.equal(nestedIssues[0]?.pointer, "/args/wave");
  } finally {
    fixture.dispose();
  }
});

test("duplicate-key offsets are UTF-16 code units, not UTF-8 bytes", () => {
  const fixture = makeJsonScenarioFixture();
  try {
    const text = '{\n  "pad": "\u{1F600}\u{1F600}",\n  "meta": 1,\n  "meta": 2\n}\n';
    const first = text.indexOf('"meta"');
    const second = text.indexOf('"meta"', first + 1);
    const issues = issuesFor(fixture.write(DRAFT_RELATIVE, text));
    assert.deepEqual(codes(issues), ["duplicate-key"]);
    assert.equal(issues[0]?.offset, second, "the offset is the string index of the repeated key");
    assert.notEqual(issues[0]?.offset, Buffer.byteLength(text.slice(0, second)), "a byte offset would be four units larger per emoji");
  } finally {
    fixture.dispose();
  }
});

test("integer literals outside the safe range are refused by name", () => {
  const fixture = makeJsonScenarioFixture();
  try {
    const unsafe = fixture.write(
      "scenarios/drafts/incident/run-1/unsafe.scenario.json",
      '{\n  "args": {\n    "big": 9007199254740993\n  }\n}\n',
    );
    const unsafeIssues = issuesFor(unsafe);
    assert.deepEqual(codes(unsafeIssues), ["unsafe-integer"]);
    assert.equal(unsafeIssues[0]?.pointer, "/args/big");
    assert.equal(unsafeIssues[0]?.kind, "syntax");

    const overflow = fixture.write("scenarios/drafts/incident/run-1/overflow.scenario.json", '{\n  "args": {\n    "huge": 1e400\n  }\n}\n');
    const overflowIssues = issuesFor(overflow);
    assert.deepEqual(codes(overflowIssues), ["non-finite-number"]);
    assert.equal(overflowIssues[0]?.pointer, "/args/huge");
  } finally {
    fixture.dispose();
  }
});

test("loading never executes the target and creates no artifacts", () => {
  const fixture = makeJsonScenarioFixture();
  try {
    const marker = join(fixture.root, "target-ran.marker");
    const target = fixture.write(
      "target.mjs",
      `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(marker)}, "ran");\n`,
    );
    const path = fixture.write(DRAFT_RELATIVE, json(draftDocument({ target: { path: target, sha256: "1".repeat(64) } })));
    const result = loadJsonScenario({ path });
    assert.equal(result.ok, true, result.ok ? "" : JSON.stringify(result.issues));
    assert.equal(existsSync(marker), false, "A1 validates; it must never run the target");
    assert.equal(existsSync(join(fixture.root, ".pi", "artifacts")), false, "A1 writes no simulation artifacts");
  } finally {
    fixture.dispose();
  }
});

test("a relative path, a missing file and a directory are refused as unreadable source", () => {
  const fixture = makeJsonScenarioFixture();
  try {
    assert.deepEqual(codes(issuesFor("scenarios/drafts/x/y.scenario.json")), ["invalid-path"]);
    assert.deepEqual(codes(issuesFor(join(fixture.root, "missing.scenario.json"))), ["unreadable-source"]);
    assert.deepEqual(codes(issuesFor(join(fixture.root, "scenarios"))), ["unreadable-source"]);
  } finally {
    fixture.dispose();
  }
});

test("malformed JSON is refused without a partial document", () => {
  const fixture = makeJsonScenarioFixture();
  try {
    const issues = issuesFor(fixture.write(DRAFT_RELATIVE, "{ this is not json }\n"));
    assert.equal(issues.length > 0, true);
    for (const issue of issues) {
      assert.equal(issue.code, "malformed-json");
      assert.equal(issue.kind, "syntax");
      assert.equal(typeof issue.offset, "number");
      assert.equal(typeof issue.line, "number");
      assert.equal(typeof issue.column, "number");
    }
  } finally {
    fixture.dispose();
  }
});
