import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { loadVendorManifest, sha256Bytes, vendorRoot } from "../../src/vendor/manifest.ts";
import { availableUpstream, LOCKED_DEPENDENCIES, parseTransformedRegion, upstreamProvenanceProblems } from "./provenance.ts";

/**
 * Bite proofs for the two provenance channels that the digests cannot constrain
 * (review R4, pi-workflow-simulator#17): the declared type projection and the
 * declared import header.
 *
 * Every fixture starts from the committed vendored file and re-records the digest
 * after mutating it, so the *only* detector left standing is the rule under test.
 * A gate that read the projection back out of the vendored file (the pre-#17
 * behaviour) could not fail these, which is exactly what they assert.
 */
const ROOT = vendorRoot();
const UPSTREAM = availableUpstream(ROOT);
const MANIFEST = "src/vendor/manifest";
const AGENT_NAMES = "src/vendor/pi-subagents/agent-names.ts";
const EDIT_DISTANCE = "src/vendor/pi-subagents/shared/edit-distance.ts";
const AGENT_NAMES_ENTRIES = ["agent-names", "edit-distance"];
const AGENT_NAMES_FILES = [AGENT_NAMES, EDIT_DISTANCE];

interface Fixture {
  readonly root: string;
  /** Rewrites vendored bytes and re-records their digest, blinding the digest check. */
  write(vendoredPath: string, bytes: string): void;
  /** Rewrites one entry's transformedRegion in the copied manifest. */
  setRule(name: string, rule: string): void;
  dispose(): void;
}

function newFixture(entries: readonly string[], vendoredPaths: readonly string[]): Fixture {
  const root = mkdtempSync("/mnt/tmp/pi-workflow-simulator-projection-");
  mkdirSync(join(root, MANIFEST), { recursive: true });
  for (const name of entries) {
    writeFileSync(join(root, MANIFEST, `${name}.json`), readFileSync(join(ROOT, MANIFEST, `${name}.json`)));
  }
  for (const vendoredPath of vendoredPaths) {
    mkdirSync(dirname(join(root, vendoredPath)), { recursive: true });
    writeFileSync(join(root, vendoredPath), readFileSync(join(ROOT, vendoredPath)));
  }
  const write = (vendoredPath: string, bytes: string): void => {
    writeFileSync(join(root, vendoredPath), bytes);
    const owner = entries.find((name) => {
      const raw = JSON.parse(readFileSync(join(root, MANIFEST, `${name}.json`), "utf8")) as { vendoredPath?: string };
      return raw.vendoredPath === vendoredPath;
    });
    assert.ok(owner, `no fixture manifest entry owns ${vendoredPath}`);
    const manifestPath = join(root, MANIFEST, `${owner}.json`);
    const raw = JSON.parse(readFileSync(manifestPath, "utf8")) as Record<string, unknown>;
    raw["vendoredSha256"] = sha256Bytes(bytes);
    writeFileSync(manifestPath, JSON.stringify(raw));
  };
  const setRule = (name: string, rule: string): void => {
    const manifestPath = join(root, MANIFEST, `${name}.json`);
    const raw = JSON.parse(readFileSync(manifestPath, "utf8")) as Record<string, unknown>;
    assert.notEqual(raw["transformedRegion"], rule, "the rule mutation must change the declaration");
    raw["transformedRegion"] = rule;
    writeFileSync(manifestPath, JSON.stringify(raw));
  };
  return { root, write, setRule, dispose: () => rmSync(root, { recursive: true, force: true }) };
}

/** Problems for a mutated agent-names rule; the vendored bytes stay exactly as committed. */
function agentNamesRuleProblems(transform: (rule: string) => string): string[] {
  const fixture = newFixture(AGENT_NAMES_ENTRIES, AGENT_NAMES_FILES);
  try {
    const entry = loadVendorManifest(ROOT).find((candidate) => candidate.vendoredPath === AGENT_NAMES);
    assert.ok(entry, "the agent-names entry must exist");
    fixture.setRule("agent-names", transform(entry.transformedRegion));
    return upstreamProvenanceProblems({ root: fixture.root, upstreamRoot: UPSTREAM });
  } finally {
    fixture.dispose();
  }
}

/** Problems for exact agent-names bytes; the two entries are the file's whole import surface. */
function agentNamesWith(bytes: string): string[] {
  const fixture = newFixture(AGENT_NAMES_ENTRIES, AGENT_NAMES_FILES);
  try {
    fixture.write(AGENT_NAMES, bytes);
    return upstreamProvenanceProblems({ root: fixture.root, upstreamRoot: UPSTREAM });
  } finally {
    fixture.dispose();
  }
}

/** Problems for a mutated agent-names copy: the mutation must apply or the proof is void. */
function agentNamesProblems(transform: (bytes: string) => string): string[] {
  const source = readFileSync(join(ROOT, AGENT_NAMES), "utf8");
  const bytes = transform(source);
  assert.notEqual(bytes, source, "the mutation target must exist in the vendored file");
  return agentNamesWith(bytes);
}

function singleProblem(transform: (bytes: string) => string): string {
  const problems = agentNamesProblems(transform);
  assert.equal(problems.length, 1, problems.join("\n"));
  return problems[0] ?? "";
}

test("a projection span must be exactly one upstream declaration", () => {
  const shifted = agentNamesRuleProblems((rule) => rule.replace("AgentConfig@137-201", "AgentConfig@138-201"));
  assert.equal(shifted.length, 1, shifted.join("\n"));
  assert.match(shifted[0] ?? "", /projection AgentConfig@138-201 does not start at "export interface AgentConfig \{"/u);

  const short = agentNamesRuleProblems((rule) => rule.replace("AgentConfig@137-201", "AgentConfig@137-200"));
  assert.equal(short.length, 1, short.join("\n"));
  assert.match(short[0] ?? "", /projection AgentConfig@137-200 does not end at the declaration's closing brace/u);
});

test("a projection may only keep members its own declared declaration owns", () => {
  // "task" is declared at ChainStepConfig@225, outside AgentConfig@137-201.
  const foreign = agentNamesRuleProblems((rule) => rule.replace("keep=name,localName,description,aliases,source,discoveryPriority", "keep=name,task"));
  assert.equal(foreign.length, 1, foreign.join("\n"));
  assert.match(foreign[0] ?? "", /projection AgentConfig@137-201 keeps a member that is not declared upstream: "task"/u);

  const repeated = agentNamesRuleProblems((rule) => rule.replace("keep=name,localName,", "keep=name,name,localName,"));
  assert.equal(repeated.length, 1, repeated.join("\n"));
  assert.match(repeated[0] ?? "", /projection AgentConfig@137-201 lists "name" more than once/u);
});

test("a member borrowed from a different upstream declaration is refused", () => {
  // "description: string;" exists upstream at 252 (ChainConfig), inside the old
  // single AgentConfig@137-270 span. Substring membership accepted it; a
  // per-declaration span cannot.
  const problem = singleProblem((bytes) =>
    bytes.replace(
      "\tpackageSpecified?: boolean;\n\tdiscoveryPriority?: number;",
      "\tpackageSpecified?: boolean;\n\tdiscoveryPriority?: number;\n\tdescription: string;",
    ),
  );
  assert.match(problem, /declaration "AgentDiscoveryDiagnostic"/u);
  assert.match(problem, /"description" is not declared in AgentDiscoveryDiagnostic@265-270/u);
});

test("a duplicated member is not accepted as a second substring hit", () => {
  const problem = singleProblem((bytes) =>
    bytes.replace("\tname: string;\n\tlocalName?: string;", "\tname: string;\n\tname: string;\n\tlocalName?: string;"),
  );
  assert.match(problem, /declaration "AgentConfig" declares "name" more than once/u);
});

test("a retyped member is named together with the declaration that owns it", () => {
  const problem = singleProblem((bytes) =>
    bytes.replace("\tname: string;\n\tlocalName?: string;", "\tname: number;\n\tlocalName?: string;"),
  );
  assert.match(problem, /declaration "AgentConfig" member "name" changed/u);
  assert.match(problem, /upstream "\\tname: string;"/u);
});

test("dropping optionality from a member is a change, not a cosmetic one", () => {
  const problem = singleProblem((bytes) => bytes.replace("\tlocalName?: string;", "\tlocalName: string;"));
  assert.match(problem, /declaration "AgentConfig" member "localName" changed/u);
});

test("renaming a member is reported on both sides of the rename", () => {
  const problems = agentNamesProblems((bytes) => bytes.replace("\taliases?: string[];", "\taka?: string[];"));
  assert.equal(problems.length, 2, problems.join("\n"));
  const joined = problems.join("\n");
  assert.match(joined, /member "aka" is not declared in AgentConfig@137-201/u);
  assert.match(joined, /declaration "AgentConfig" is missing declared member "aliases"/u);
});

test("a runtime statement inside a declaration is not a member", () => {
  const problem = singleProblem((bytes) =>
    bytes.replace("\tpackageSpecified?: boolean;\n", "\tpackageSpecified?: boolean;\n\tconst injected = 1;\n"),
  );
  assert.match(problem, /declaration "AgentDiscoveryDiagnostic" line "\\tconst injected = 1;" is not a member declaration/u);
});

test("a statement parked outside the declarations is refused even when upstream contains it", () => {
  // "const MAX_LISTED_AGENTS = 30;" is a verbatim upstream line (agents.ts:349, a
  // declared slice). A substring check over the projection cannot see it; the
  // declaration parser can.
  const problem = singleProblem((bytes) => `${bytes}\nconst MAX_LISTED_AGENTS = 30;\n`);
  assert.match(problem, /"const MAX_LISTED_AGENTS = 30;" is outside any projection declaration/u);
});

test("reordering members is drift, not a projection", () => {
  const problem = singleProblem((bytes) =>
    bytes.replace("\tname: string;\n\tlocalName?: string;", "\tlocalName?: string;\n\tname: string;"),
  );
  assert.match(problem, /declaration "AgentConfig" members are reordered/u);
});

test("a changed declaration header is named, so a flattened view cannot pass as inherited", () => {
  const problem = singleProblem((bytes) =>
    bytes.replace(
      "export interface AgentDiscoveryDiagnostic extends ChainDiscoveryDiagnostic {",
      "export interface AgentDiscoveryDiagnostic {",
    ),
  );
  assert.match(problem, /declaration "AgentDiscoveryDiagnostic" header drifted/u);
  assert.match(problem, /expected "export interface AgentDiscoveryDiagnostic extends ChainDiscoveryDiagnostic \{"/u);
});

test("a missing projection declaration and an undeclared extra one are both named", () => {
  const missing = agentNamesProblems((bytes) =>
    bytes.replace(
      "export interface ChainDiscoveryDiagnostic {\n\tsource: AgentSource;\n\tfilePath: string;\n\terror: string;\n}\n\n",
      "",
    ),
  );
  assert.match(missing.join("\n"), /projection position 2 is "AgentDiscoveryDiagnostic", expected "ChainDiscoveryDiagnostic"/u);
  assert.match(missing.join("\n"), /declaration "AgentDiscoveryDiagnostic" is missing from the projection block/u);

  const extra = singleProblem((bytes) => `${bytes}\nexport interface Injected {\n\tinjected: string;\n}\n`);
  assert.match(extra, /undeclared projection declaration "Injected"/u);
});

test("a projection block that disappears is named, not silently accepted", () => {
  const problem = singleProblem((bytes) => bytes.slice(0, bytes.indexOf("// --- type projection: ")));
  assert.match(problem, /transformedRegion declares 3 projection declaration\(s\) but the vendored file carries no projection block/u);
});

test("a projection block with no declaration behind it is refused", () => {
  // The reverse direction of the census: bytes that claim a projection the rule
  // never declared must fail, otherwise the block itself becomes a free channel.
  const fixture = newFixture(["edit-distance"], [EDIT_DISTANCE]);
  try {
    const source = readFileSync(join(ROOT, EDIT_DISTANCE), "utf8");
    fixture.write(EDIT_DISTANCE, `${source}// --- type projection: EditDistance@1-1\n`);
    const problems = upstreamProvenanceProblems({ root: fixture.root, upstreamRoot: UPSTREAM });
    assert.equal(problems.length, 1, problems.join("\n"));
    assert.match(problems[0] ?? "", /carries a projection block but transformedRegion declares none/u);
  } finally {
    fixture.dispose();
  }
});

test("the projection grammar demands one span and one member list per declaration", () => {
  // The pre-#17 form is a single opaque span, which is how the name and the
  // cross-declaration content disagreed. It must not parse at all.
  assert.throws(
    () => parseTransformedRegion("extract header=1 lines=37-37;projection AgentConfig@137-270"),
    /keep=/u,
  );
});

test("the manifest names every upstream declaration span it projects", () => {
  const entry = loadVendorManifest(ROOT).find((candidate) => candidate.vendoredPath === AGENT_NAMES);
  assert.ok(entry, "the agent-names entry must exist");
  const rule = parseTransformedRegion(entry.transformedRegion);
  assert.equal(rule.kind, "extract");
  if (rule.kind !== "extract") return;
  assert.deepEqual(
    rule.projections.map((projection) => [projection.name, projection.from, projection.to, [...projection.members]]),
    [
      ["AgentConfig", 137, 201, ["name", "localName", "description", "aliases", "source", "discoveryPriority"]],
      ["ChainDiscoveryDiagnostic", 259, 263, ["source", "filePath", "error"]],
      ["AgentDiscoveryDiagnostic", 265, 270, ["name", "runtimeName", "packageSpecified", "discoveryPriority"]],
    ],
  );
});

test("the manifest-wide projection census is exactly these four declaration spans", () => {
  // Full-domain scan: every manifest entry, no filter, no early exit. A projection
  // added, dropped or re-spanned anywhere shows up here as a diff.
  const declared = loadVendorManifest(ROOT).flatMap((entry) => {
    const rule = parseTransformedRegion(entry.transformedRegion);
    return rule.kind === "extract"
      ? rule.projections.map((projection) => `${entry.vendoredPath}#${projection.name}@${projection.from}-${projection.to}`)
      : [];
  });
  assert.deepEqual(declared, [
    "src/vendor/pi-subagents/agent-names.ts#AgentConfig@137-201",
    "src/vendor/pi-subagents/agent-names.ts#ChainDiscoveryDiagnostic@259-263",
    "src/vendor/pi-subagents/agent-names.ts#AgentDiscoveryDiagnostic@265-270",
    "src/vendor/pi-subagents/shared/types.ts#SingleResult@1279-1367",
  ]);
});

test("a header import that names no registered vendored file fails in provenance, not typecheck", () => {
  const problem = singleProblem((bytes) => bytes.replace('from "./shared/edit-distance.ts"', 'from "./not-registered.ts"'));
  assert.match(problem, /header line 1 imports \.\/not-registered\.ts, which resolves to src\/vendor\/pi-subagents\/not-registered\.ts/u);
  assert.match(problem, /not a manifest-registered vendored file/u);
});

test("an unregistered header target fails even when the upstream checkout is absent", () => {
  // The header check needs only the manifest registry; an absent checkout must not
  // be able to switch it off (it degrades to manifest anchoring, not to a pass).
  const fixture = newFixture(AGENT_NAMES_ENTRIES, AGENT_NAMES_FILES);
  try {
    const source = readFileSync(join(ROOT, AGENT_NAMES), "utf8");
    fixture.write(AGENT_NAMES, source.replace('from "./shared/edit-distance.ts"', 'from "./not-registered.ts"'));
    const problems = upstreamProvenanceProblems({ root: fixture.root, upstreamRoot: join(fixture.root, "absent") });
    assert.ok(
      problems.some((problem) => problem.includes("not a manifest-registered vendored file")),
      problems.join("\n"),
    );
    assert.ok(
      problems.some((problem) => problem.includes("is missing from the checkout")),
      "the fixture must really be running without upstream bytes",
    );
  } finally {
    fixture.dispose();
  }
});

test("a header import of an unlocked package is refused", () => {
  const problem = singleProblem((bytes) => bytes.replace('from "./shared/edit-distance.ts"', 'from "left-pad"'));
  assert.match(problem, /imports left-pad, which is neither a registered vendored file nor a locked dependency/u);
});

test("the locked dependency list is exactly the runtime dependency set", () => {
  // A header may import a package only if package.json locks it. Keeping this
  // equality asserted stops the allowlist from silently accepting a package the
  // repository does not depend on (and vice versa).
  const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { dependencies?: Record<string, string> };
  assert.deepEqual([...LOCKED_DEPENDENCIES].sort(), Object.keys(pkg.dependencies ?? {}).sort());
});

test("the declared header keeps working for a registered file, a builtin and the locked dependency", () => {
  assert.deepEqual(agentNamesWith(readFileSync(join(ROOT, AGENT_NAMES), "utf8")), [], "the committed header must stay clean");
  for (const specifier of ["node:path", "acorn"]) {
    const problems = agentNamesProblems((bytes) => bytes.replace("./shared/edit-distance.ts", specifier));
    assert.deepEqual(problems, [], `specifier ${specifier} must be allowed`);
  }
});
