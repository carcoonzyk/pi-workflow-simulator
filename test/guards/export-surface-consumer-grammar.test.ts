import test, { after } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";

import {
  FIXTURES,
  cleanup,
  codes,
  diagnosticsFor,
  expectReport,
  makeSandboxRoot,
  readText,
  runEntry,
  workspace,
} from "../fixtures/export-surface/harness.ts";
import { writeRegistry } from "../fixtures/export-surface/ledger.ts";
import {
  EXTENSION_CONSUMER,
  REGISTERED_CONSUMERS,
  TOOLS_CONSUMER,
  TOOLS_FILE,
  consumerExceptions,
  writeConsumerProject,
  writeConsumerReplay,
  type ConsumerProjectSpec,
} from "../fixtures/export-surface/consumer-roots.ts";

/**
 * Consumer grammar teeth (pi-workflow-simulator#102).
 *
 * #96 left the exception consumer grammar closed on \`package.json#scripts.<name>\`, so a
 * \`dist\` or \`tools\` consumer could not be named at all and every non-script claim was
 * unverifiable by construction. The grammar is now three **derivable** forms, and this file
 * pins each of them against the production entry:
 *
 * 1. \`package.json#scripts.<name>\` - unchanged, the string dynamic import;
 * 2. \`package.json#pi.extensions.<index>\` - the only legal way to name a dist consumer:
 *    the route is mapped through \`tsconfig.build.json\` back to the authored module, then
 *    along its re-export chain;
 * 3. \`file#<bin|tools|scripts>/<path>\` - a first-party runtime file that imports or
 *    re-exports the symbol.
 *
 * Both directions are derived from real files, so removing a consumer and gaining one are
 * separate named refusals; a banned root (\`src\`, \`test\`, \`dist\` or an unregistered
 * prefix) is refused with the legal grammar echoed, and an unresolvable derivation fails
 * closed with a reason instead of silently shrinking the set.
 */
const SANDBOX = makeSandboxRoot("export-surface-consumer-grammar");
after(() => cleanup(SANDBOX));

interface CaseSpec {
  readonly project?: ConsumerProjectSpec;
  readonly exceptions?: readonly Record<string, unknown>[];
}

interface Case {
  readonly root: string;
  readonly replayDir: string;
  readonly reportPath: string;
}

function buildCase(name: string, spec: CaseSpec = {}): Case {
  const root = workspace(SANDBOX, name);
  writeConsumerProject(root, spec.project ?? {});
  const replayDir = writeConsumerReplay(root);
  writeRegistry(root, { exceptionEntries: spec.exceptions ?? consumerExceptions() });
  return { root, replayDir, reportPath: join(root, "report.json") };
}

function run(testCase: Case) {
  const result = runEntry({
    root: testCase.root,
    reportPath: testCase.reportPath,
    extraArgs: ["--replay", testCase.replayDir, "--knip-version", "6.44.2"],
  });
  return { result, report: expectReport(result) };
}

// ---------------------------------------------------------------------------
// 1. The three derivable forms exist in a real tree.
// ---------------------------------------------------------------------------

test("a script, a pi.extensions route and a tools file are all derived as consumers of the same export", () => {
  const { result, report } = run(buildCase("three-forms"));

  assert.deepEqual(codes(report), [], "a ledger that registers exactly the tree's consumers must pass");
  assert.equal(result.status, 0, "the public entry must exit 0");
  assert.equal(report.probes?.ok, true, "every probe must pass");
  assert.equal(report.probes?.results.length, 2, "both catalog identities must be audited");
  for (const record of report.probes?.results ?? []) {
    assert.deepEqual(record.consumers.actual, [...REGISTERED_CONSUMERS].sort(), `${record.identity}: all three forms must be derived from the tree`);
    assert.deepEqual(record.consumers.missing, [], `${record.identity}: nothing registered may be unproven`);
    assert.deepEqual(record.consumers.extra, [], `${record.identity}: nothing unregistered may exist`);
  }
  // The tree really carries the two non-script consumers, so this is not a parser-only
  // claim: the extension route is materialised in package.json and the tools file exists
  // with a real import of the barrel.
  assert.match(readText(join(SANDBOX, "three-forms", "package.json")), /"extensions": \[\s*"\.\/dist"\s*\]/u);
  assert.match(readText(join(SANDBOX, "three-forms", TOOLS_FILE)), /import \{ catalogIndexScript \}/u);
  assert.ok(readText(join(FIXTURES, "consumer-roots.ts")).includes(EXTENSION_CONSUMER));
});

test("a tools consumer that stops importing the symbol is a named STALE_EXCEPTION_CONSUMER", () => {
  const { result, report } = run(buildCase("tools-dropped", { project: { tools: { [TOOLS_FILE]: "export const reach = 1;\n" } } }));

  assert.equal(result.status, 1, "losing a registered consumer must fail the gate");
  assert.deepEqual(codes(report), ["STALE_EXCEPTION_CONSUMER"], "the refusal must name the consumer mechanism");
  for (const item of diagnosticsFor(report, "STALE_EXCEPTION_CONSUMER")) {
    assert.deepEqual(item.missing, [TOOLS_CONSUMER], `${item.identity}: the file consumer must be named as unproven`);
    assert.deepEqual(item.extra, [], "nothing was gained, so nothing may be extra");
  }
});

test("a second tools file that reaches the symbol is a named STALE_EXCEPTION_CONSUMER with the gained consumer", () => {
  const gained = "tools/second-consumer.mjs";
  const project = {
    tools: {
      [TOOLS_FILE]: 'import { catalogIndexScript } from "../src/catalog/index.ts";\n\nexport const reach = catalogIndexScript;\n',
      [gained]: 'export { catalogIndexScript } from "../src/catalog/index.ts";\n',
    },
  };
  const { result, report } = run(buildCase("tools-gained", { project }));

  // The report is asserted before the exit status on purpose: the gained-consumer half-axis is
  // what this tooth exists for, so removing it must kill *this* line, not a generic status check.
  for (const item of diagnosticsFor(report, "STALE_EXCEPTION_CONSUMER")) {
    assert.deepEqual(item.extra, [`file#${gained}`], `${item.identity}: the consumer only the tree has must be reported`);
    assert.deepEqual(item.missing, [], "nothing was removed, so nothing may be unproven");
  }
  assert.deepEqual(codes(report), ["STALE_EXCEPTION_CONSUMER"]);
  assert.equal(result.status, 1);
});

test("removing package.json#pi.extensions removes the extension consumer, named as missing", () => {
  const { result, report } = run(buildCase("extension-removed", { project: { extensions: null } }));

  assert.equal(result.status, 1);
  assert.deepEqual(codes(report), ["STALE_EXCEPTION_CONSUMER"]);
  for (const item of diagnosticsFor(report, "STALE_EXCEPTION_CONSUMER")) {
    assert.deepEqual(item.missing, [EXTENSION_CONSUMER], `${item.identity}: the extension route must be named`);
  }
});

test("a second pi.extensions entry is a distinct consumer identity, so a gained index fails by name", () => {
  const { result, report } = run(buildCase("extension-gained", { project: { extensions: ["./dist", "./dist"] } }));

  for (const item of diagnosticsFor(report, "STALE_EXCEPTION_CONSUMER")) {
    assert.deepEqual(item.extra, ["package.json#pi.extensions.1"], `${item.identity}: the index is part of the identity`);
  }
  assert.deepEqual(codes(report), ["STALE_EXCEPTION_CONSUMER"]);
  assert.equal(result.status, 1);
});

// ---------------------------------------------------------------------------
// 2. Banned roots and unresolvable derivation fail by name.
// ---------------------------------------------------------------------------

const BANNED: readonly { readonly id: string; readonly message: RegExp }[] = [
  { id: "file#src/catalog/index.ts", message: /census body/u },
  { id: "file#test/catalog.test.ts", message: /not shipment evidence/u },
  { id: "file#dist/index.js", message: /build mirror/u },
  { id: "file#docs/regenerate.mjs", message: /not a registered consumer grammar/u },
];

for (const arm of BANNED) {
  test(`a consumer identifier outside the grammar is REGISTRY_SCHEMA_INVALID and echoes it: ${arm.id}`, () => {
    const exceptions = consumerExceptions(() => ({
      runtimeProbe: { argv: ["node", "-e", "process.exit(0)", "--"], expectExit: 0, timeout: 10_000, consumers: [arm.id] },
    }));
    const { result, report } = run(buildCase(`banned-${arm.id.replace(/[^a-z0-9]+/giu, "-")}`, { exceptions }));

    assert.equal(result.status, 1, "an unverifiable consumer claim must fail the gate");
    assert.deepEqual(codes(report), ["REGISTRY_SCHEMA_INVALID"], "the refusal must be the schema code");
    const named = diagnosticsFor(report, "REGISTRY_SCHEMA_INVALID").find((item) => (item.illegal ?? []).includes(arm.id));
    assert.ok(named !== undefined, "the refusal must name the illegal identifier");
    assert.match(named?.message ?? "", arm.message, "the refusal must say why that root is banned");
    assert.deepEqual(
      named?.grammar,
      ["package.json#scripts.<script name>", "package.json#pi.extensions.<index>", "file#<bin|tools|scripts>/<repository-relative path>"],
      "the refusal must echo the legal grammar",
    );
    assert.equal(report.diff.status, "skipped", "an invalid ledger classifies nothing");
    assert.equal(report.probes?.results.length, 0, "an invalid ledger executes no probe");
  });
}

test("a derivation that cannot be resolved fails closed with a reason instead of shrinking the set", () => {
  const { result, report } = run(buildCase("extension-unresolvable", { project: { extensions: ["./lib"] } }));

  assert.equal(result.status, 1);
  assert.deepEqual(codes(report), ["STALE_EXCEPTION_CONSUMER"], "an unprovable consumer set is stale, not silently empty");
  for (const item of diagnosticsFor(report, "STALE_EXCEPTION_CONSUMER")) {
    assert.deepEqual(item.missing, [...REGISTERED_CONSUMERS].sort(), `${item.identity}: every registered consumer is unproven`);
    assert.deepEqual(item.extra, []);
    assert.ok(
      (item.reasons ?? []).some((reason) => /outputDir/u.test(reason)),
      `${item.identity}: the refusal must say why the route could not be derived, got ${JSON.stringify(item.reasons ?? [])}`,
    );
  }
});
