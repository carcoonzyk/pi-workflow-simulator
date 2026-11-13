/**
 * Registry identity, closure and digest (pi-workflow-simulator#39 Resolution
 * sections 1 and 5; ticket #50).
 *
 * The census is two-way: the published set is compared as a whole against the
 * fourteen predicates #39 decided on (eleven published + three admitted by the
 * W9/oracle2 ruling), so neither an extra alias nor a silently dropped predicate
 * can pass. The digest tests are the registry's teeth: it must
 * ignore registration order and indentation, and move for any schema or
 * implementation change.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { PREDICATE_REGISTRY } from "../../src/predicates/index.ts";
import { computeRegistryDigest, type RegistryDigestEntry } from "../../src/predicates/digest.ts";
import { sharedImplementationSources } from "../../src/predicates/implementation-sources.ts";

/**
 * The closed set after the W9/oracle2 admission (#39 comment 9661; map #37
 * supersede). Still a hard-coded, two-way census: the count is written out, the
 * sorted identity list is compared as a whole and the spec-rendered set must be
 * the same array, so a dropped predicate, an extra alias or a second version each
 * fail here rather than being absorbed by "at least".
 */
const EXPECTED_IDS = [
  "dispatch.shape@1",
  "launch.before@1",
  "launch.count@1",
  "launch.declarations@1",
  "launch.lifecycle@1",
  "launch.param@1",
  "launch.result@1",
  "launch.sequence@1",
  "launch.task.json@1",
  "launch.text@1",
  "output.bindings@1",
  "result.field@1",
  "run.execution@1",
  "writes.no_overlap@1",
];

/** The three identities the admission added; everything else must predate it. */
const ADMITTED_IDS = ["launch.lifecycle@1", "launch.result@1", "run.execution@1"] as const;

/** The exact pre-admission digest recorded in #39 comment 9661 section 4. */
const PRE_ADMISSION_DIGEST = "9d190d64a54e0b3835faddc17e9bfa725aaf10b5bff36ba86e7e36bf53ce51e7";

/**
 * The published fourteen-predicate digest, pinned as a literal.
 *
 * "not equal to the old one" is too weak a guard: it passes for any accidental
 * edit of a schema or an implementation, and it cannot tell a deliberate admission
 * from a regression. The literal is the value this round's reports carry.
 */
const ADMISSION_DIGEST = "e6d1e0ec0ca1ca3a708f30cc3440e6917e12c44c96709f6403e3fb20ac5d79e0";

/** The spec each published identity resolves to; a missing one fails the census. */
function specsOf(): readonly { readonly name: string; readonly version: number }[] {
  return EXPECTED_IDS.map((id) => {
    const found = PREDICATE_REGISTRY.lookup(id);
    assert.equal(found.ok, true, `${id} must resolve; the census reads the registry, not its input list`);
    if (!found.ok) return { name: "", version: 0 };
    return { name: found.spec.name, version: found.spec.version };
  });
}

test("the published registry is exactly the fourteen versioned predicates of #39", () => {
  assert.deepEqual(PREDICATE_REGISTRY.ids(), EXPECTED_IDS);
  assert.equal(PREDICATE_REGISTRY.size, 14);
  // The census is two-way through the published surface (pi-workflow-simulator#95
  // wave 8 retired the exported input list): every expected identity resolves to a
  // spec whose own name@version renders that identity, and the registry publishes
  // nothing else.
  assert.deepEqual(
    specsOf()
      .map((spec) => `${spec.name}@${spec.version}`)
      .sort(),
    EXPECTED_IDS,
  );
  const names = specsOf().map((spec) => spec.name);
  assert.deepEqual([...new Set(names)], [...names].sort(), "one version per predicate name, and the names are unique");
});

test("the pre-admission eleven-predicate identity is pinned and the published digest has moved", () => {
  // The eleven-predicate digest could only be recomputed by re-assembling a second
  // registry from the input list, which pi-workflow-simulator#95 wave 8 retired (one
  // closed set, built once). What stays asserted is the pair that has teeth: the
  // published digest is *not* the historical one, and it is exactly the literal this
  // round ships. A schema or implementation edit moves it and fails here.
  assert.equal(ADMITTED_IDS.length, 3, "the admission adds exactly three identities and changes none of the existing ones");
  for (const id of ADMITTED_IDS) assert.equal(PREDICATE_REGISTRY.lookup(id).ok, true, `${id} must be published`);
  assert.notEqual(PREDICATE_REGISTRY.digest(), PRE_ADMISSION_DIGEST, "the fourteen-predicate registry is a different assertion implementation");
  assert.equal(PREDICATE_REGISTRY.digest(), ADMISSION_DIGEST, "the published digest is the value this round ships, not merely a different one");
});

test("every identity resolves to a spec with a closed params schema and a summary", () => {
  for (const id of EXPECTED_IDS) {
    const found = PREDICATE_REGISTRY.lookup(id);
    assert.equal(found.ok, true, `${id} must resolve`);
    if (!found.ok) continue;
    assert.equal(found.id, id);
    // Every predicate's params are an object or a union of objects: no predicate
    // may take a bare scalar, which is what keeps the params self-describing.
    assert.ok(found.spec.params.kind === "object" || found.spec.params.kind === "union", `${id} params schema must be object|union`);
    assert.ok(found.spec.summary.length > 20, `${id} must describe the mechanism it checks`);
  }
});

test("an unknown name, a wrong version and a bare name are three named refusals", () => {
  const unknownName = PREDICATE_REGISTRY.lookup("launch.nope@1");
  assert.equal(unknownName.ok, false);
  if (!unknownName.ok) {
    assert.equal(unknownName.code, "unknown-predicate");
    assert.match(unknownName.message, /launch\.nope/);
    assert.match(unknownName.message, /launch\.count/, "the refusal lists the published identities");
  }

  const wrongVersion = PREDICATE_REGISTRY.lookup("launch.count@2");
  assert.equal(wrongVersion.ok, false);
  if (!wrongVersion.ok) {
    assert.equal(wrongVersion.code, "unknown-version");
    assert.match(wrongVersion.message, /@1/, "the refusal names the version that does exist");
  }

  const bare = PREDICATE_REGISTRY.lookup("launch.count");
  assert.equal(bare.ok, false);
  if (!bare.ok) {
    assert.equal(bare.code, "unknown-predicate");
    assert.match(bare.message, /ID@version/);
  }

  const notAVersion = PREDICATE_REGISTRY.lookup("launch.count@one");
  assert.equal(notAVersion.ok, false);
  if (!notAVersion.ok) assert.equal(notAVersion.code, "unknown-version");
});

test("a duplicate identity or a malformed spec is refused by the module that builds the one registry", () => {
  // The assembler is module-internal (pi-workflow-simulator#95 wave 8), so its refusal
  // is the *module initialization* itself: the published registry only exists because
  // `createRegistry(PREDICATE_SPECS)` accepted the set at import time. A duplicate id or
  // a malformed spec in the published set therefore fails every test in this file at
  // load, and the integrity below is what that acceptance produced.
  for (const id of EXPECTED_IDS) {
    const found = PREDICATE_REGISTRY.lookup(id);
    assert.equal(found.ok, true, `${id}: a malformed spec could not have been registered`);
    if (!found.ok) continue;
    const spec = found.spec;
    assert.equal(typeof spec.evaluate, "function", `${id}: a predicate without an evaluator is a malformed spec`);
    assert.equal(Number.isInteger(spec.version) && spec.version >= 1, true, `${id}: the version must be a positive integer`);
    assert.equal(`${spec.name}@${spec.version}`, id, `${id}: name and version must render the published identity`);
    assert.ok(spec.name.trim().length > 0, `${id}: a blank name is a malformed spec`);
  }
});

test("the registry digest is a stable 64-hex identity of schemas and implementations", () => {
  const digest = PREDICATE_REGISTRY.digest();
  assert.match(digest, /^[0-9a-f]{64}$/);
  assert.equal(PREDICATE_REGISTRY.digest(), digest, "a second read must answer the same digest");
});

test("the digest moves for a schema or implementation change and not for indentation", () => {
  const base: readonly RegistryDigestEntry[] = [
    { id: "a.b", version: 1, schema: { kind: "object", required: [], properties: {} }, implementation: ["() => ({ ok: true })"] },
  ];
  const schemaChanged: readonly RegistryDigestEntry[] = [
    { ...base[0]!, schema: { kind: "object", required: ["x"], properties: {} } },
  ];
  const implementationChanged: readonly RegistryDigestEntry[] = [{ ...base[0]!, implementation: ["() => ({ ok: false })"] }];
  const literalChanged: readonly RegistryDigestEntry[] = [
    { ...base[0]!, implementation: ['() => ({ ok: true, message: "a b" })'] },
  ];
  const literalTightened: readonly RegistryDigestEntry[] = [
    { ...base[0]!, implementation: ['() => ({ ok: true, message: "ab" })'] },
  ];
  // Same line breaks, different indentation: not a behaviour change.
  const multiline: readonly RegistryDigestEntry[] = [{ ...base[0]!, implementation: ["() => ({\n  ok: true\n})"] }];
  const reformatted: readonly RegistryDigestEntry[] = [{ ...base[0]!, implementation: ["() => ({\n\t\tok: true\n})"] }];

  // Registration order must not move the digest. Asserted on the digest itself, which
  // is where the sorting lives (the assembler that used to be importable is not).
  const two: readonly RegistryDigestEntry[] = [
    ...base,
    { id: "c.d", version: 1, schema: { kind: "object", required: [], properties: { a: { kind: "literal", allowed: [1] } } }, implementation: ["() => ({ ok: true })"] },
  ];
  assert.equal(computeRegistryDigest([...two].reverse()), computeRegistryDigest(two), "the rendered rows are sorted, so insertion order is irrelevant");

  assert.notEqual(computeRegistryDigest(base), computeRegistryDigest(schemaChanged), "a schema change must move the digest");
  assert.notEqual(computeRegistryDigest(base), computeRegistryDigest(implementationChanged), "an implementation change must move it");
  assert.notEqual(computeRegistryDigest(base), computeRegistryDigest(literalChanged), "a changed literal must move it");
  assert.notEqual(computeRegistryDigest(literalChanged), computeRegistryDigest(literalTightened), "whitespace inside a literal is content");
  assert.equal(
    computeRegistryDigest(multiline),
    computeRegistryDigest(reformatted),
    "indentation alone is not a behaviour change",
  );
});

test("the digest covers the shared helpers a predicate delegates to", () => {
  const sources = sharedImplementationSources();
  assert.ok(sources.length > 0);
  for (const expected of [
    "predicates/intervals.ts#lifetimesOverlap",
    "predicates/intervals.ts#sharedPaths",
    "predicates/evidence.ts#readOutput",
    "predicates/field-assertion.ts#evaluateFieldAssertion",
    "predicates/json-path.ts#resolveJsonPointer",
    "predicates/wildcard.ts#matchesWildcard",
  ]) {
    assert.ok(
      sources.some((row) => row.startsWith(expected)),
      `the digest must cover ${expected}; without it a helper change would keep the registry identity`,
    );
  }
});
