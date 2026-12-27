import test, { after } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";

import {
  cleanup,
  codes,
  diagnosticsFor,
  expectReport,
  makeSandboxRoot,
  runEntry,
  workspace,
} from "../fixtures/export-surface/harness.ts";
import { exceptionEntry, writeRegistry } from "../fixtures/export-surface/ledger.ts";
import {
  CATALOG_BARREL_IDENTITY,
  CATALOG_CONSUMERS,
  CATALOG_MODULE_IDENTITY,
  CATALOG_SCRIPTS,
  EXTRA_CATALOG_CONSUMER,
  EXTRA_CATALOG_SCRIPT,
  PROBE_ARGV,
  runtimeProbe,
  writeProbeProject,
  writeProbeReplay,
} from "../fixtures/export-surface/probe-project.ts";

/**
 * Exception teeth for pi-workflow-simulator#99 (oracle #95/9955 Q4).
 *
 * The mechanism under test is the *production* one: every case runs
 * `scripts/check-export-surface.mjs` as a child process over a ledger whose exceptions
 * carry a structured `runtimeProbe` and a set of consumer identifiers. Three claims are
 * pinned, and each is broken from the outside so the named refusal - not prose - is what
 * fails:
 *
 * 1. the probe is executed, and a probe that cannot prove the runtime path is
 *    `EXCEPTION_PROBE_FAILED` (exit mismatch, timeout, unstartable argv);
 * 2. the *actual* consumer set is compared with the registered set both ways, so dropping
 *    one equivalent consumer (or registering a consumer that no longer exists) is
 *    `STALE_EXCEPTION_CONSUMER` - the #95 N6 hole where two script consumers were deduped
 *    into one identity set;
 * 3. the pre-existing identity-level ratchet still owns identity disappearance
 *    (`STALE_EXCEPTION`), and a malformed probe is refused by the schema
 *    (`REGISTRY_SCHEMA_INVALID` / `REGISTRY_EXCEPTION_INCOMPLETE`) instead of being ignored.
 */
const SANDBOX = makeSandboxRoot("export-surface-exception-probe");
after(() => cleanup(SANDBOX));

interface CaseSpec {
  /** Package scripts the tree keeps; a removed script is a removed consumer. */
  readonly scripts?: readonly string[];
  /** Identities the census still reports; dropping one makes an exception stale. */
  readonly identities?: readonly string[];
  /** Ledger exceptions verbatim (default: both catalog identities, well-formed probes). */
  readonly exceptions?: readonly Record<string, unknown>[];
}

interface Case {
  readonly root: string;
  readonly replayDir: string;
  readonly reportPath: string;
}

function buildCase(name: string, spec: CaseSpec = {}): Case {
  const root = workspace(SANDBOX, name);
  writeProbeProject(root, spec.scripts === undefined ? {} : { scripts: spec.scripts });
  const replayDir = writeProbeReplay(root, spec.identities);
  // The ledger always audits both catalog identities; `identities` only controls what the
  // census still reports, so "an identity disappeared" stays a real disappearance.
  const exceptions =
    spec.exceptions ?? [CATALOG_MODULE_IDENTITY, CATALOG_BARREL_IDENTITY].map((identity) => exceptionEntry(identity, { runtimeProbe: runtimeProbe() }));
  writeRegistry(root, { exceptionEntries: exceptions });
  return { root, replayDir, reportPath: join(root, "report.json") };
}

function run(project: Case) {
  const result = runEntry({
    root: project.root,
    reportPath: project.reportPath,
    extraArgs: ["--replay", project.replayDir, "--knip-version", "6.44.2"],
  });
  return { result, report: expectReport(result) };
}

function identitiesOf(diagnostics: readonly { identity?: string }[]): string[] {
  return diagnostics.map((item) => item.identity ?? "").sort();
}

test("a probe-backed exception ledger passes cleanly and the report shows the probe really ran", () => {
  const { result, report } = run(buildCase("clean"));

  assert.deepEqual(codes(report), [], "a probe-backed exception ledger must not produce a diagnostic");
  assert.equal(result.status, 0, "the public entry must exit 0");
  assert.equal(report.probes?.ok, true, "the report must state that every probe passed");
  assert.equal(report.probes?.results.length, 2, "both catalog exceptions must be probed");
  for (const record of report.probes?.results ?? []) {
    assert.equal(record.status, "passed", `${record.identity}: the probe must pass`);
    assert.deepEqual(record.probe.argv, [...PROBE_ARGV], "the report must echo the executed argv");
    assert.equal(record.probe.exitCode, 0, "the probe must report the real child exit code");
    assert.deepEqual(record.consumers.actual, [...CATALOG_CONSUMERS].sort(), "the derived consumer set must be the registered one");
    assert.deepEqual(record.consumers.missing, [], `${record.identity}: no registered consumer may be unproven`);
    assert.deepEqual(record.consumers.extra, [], `${record.identity}: no unregistered consumer may exist`);
  }
});

test("dropping catalog:check while keeping catalog:index is a named STALE_EXCEPTION_CONSUMER", () => {
  const { result, report } = run(buildCase("drop-catalog-check", { scripts: ["catalog:index"] }));

  assert.equal(result.status, 1, "one removed consumer must fail the gate");
  assert.deepEqual(codes(report), ["STALE_EXCEPTION_CONSUMER"], "the refusal must name the consumer mechanism");
  const named = diagnosticsFor(report, "STALE_EXCEPTION_CONSUMER");
  assert.deepEqual(identitiesOf(named), [CATALOG_MODULE_IDENTITY, CATALOG_BARREL_IDENTITY].sort(), "every exception that declared it must be named");
  for (const item of named) {
    assert.deepEqual(item.missing, ["package.json#scripts.catalog:check"], `${item.identity}: the unproven consumer must be named`);
    assert.deepEqual(item.extra, [], "no consumer appeared that was not registered");
  }
});

test("dropping catalog:index while keeping catalog:check is a named STALE_EXCEPTION_CONSUMER", () => {
  const { result, report } = run(buildCase("drop-catalog-index", { scripts: ["catalog:check"] }));

  assert.equal(result.status, 1);
  assert.deepEqual(codes(report), ["STALE_EXCEPTION_CONSUMER"]);
  for (const item of diagnosticsFor(report, "STALE_EXCEPTION_CONSUMER")) {
    assert.deepEqual(item.missing, ["package.json#scripts.catalog:index"], `${item.identity}: the unproven consumer must be named`);
  }
});

test("dropping every consumer is a named STALE_EXCEPTION_CONSUMER, not a silently satisfied exception", () => {
  const { result, report } = run(buildCase("drop-all-consumers", { scripts: [] }));

  assert.equal(result.status, 1);
  assert.deepEqual(codes(report), ["STALE_EXCEPTION_CONSUMER"]);
  for (const item of diagnosticsFor(report, "STALE_EXCEPTION_CONSUMER")) {
    assert.deepEqual(item.missing, [...CATALOG_CONSUMERS].sort(), `${item.identity}: both consumers disappeared`);
  }
});

test("registering a consumer the tree does not have is a named STALE_EXCEPTION_CONSUMER", () => {
  const ghost = "package.json#scripts.catalog:prune";
  const exceptions = [CATALOG_MODULE_IDENTITY, CATALOG_BARREL_IDENTITY].map((identity) =>
    exceptionEntry(identity, { runtimeProbe: runtimeProbe({ consumers: [...CATALOG_CONSUMERS, ghost] }) }),
  );
  const { result, report } = run(buildCase("ghost-consumer", { exceptions }));

  assert.equal(result.status, 1);
  assert.deepEqual(codes(report), ["STALE_EXCEPTION_CONSUMER"]);
  for (const item of diagnosticsFor(report, "STALE_EXCEPTION_CONSUMER")) {
    assert.deepEqual(item.missing, [ghost], `${item.identity}: the unproven registration must be named`);
  }
});

test("a consumer the tree gained but the ledger never registered is a named STALE_EXCEPTION_CONSUMER", () => {
  // The mirror image of the ghost case: nothing was removed, the tree simply reaches the
  // export through one more script than the ledger declares. Both directions must be
  // pinned separately - a guard that only compares `missing` passes this tree silently
  // (#95 N6 regression, #99 review N5).
  const { result, report } = run(buildCase("extra-consumer", { scripts: [...CATALOG_SCRIPTS, EXTRA_CATALOG_SCRIPT] }));

  // The report is asserted first on purpose: `extra` is the half-axis this tooth exists
  // for, so it must be the assertion that dies when the half-axis is removed.
  assert.equal(report.probes?.results.length, 2, "both catalog exceptions must still be probed");
  for (const record of report.probes?.results ?? []) {
    assert.deepEqual(record.consumers.extra, [EXTRA_CATALOG_CONSUMER], `${record.identity}: the consumer only the tree has must be reported`);
    assert.deepEqual(record.consumers.missing, [], `${record.identity}: nothing was removed, so nothing may be unproven`);
    assert.deepEqual(record.consumers.registered, [...CATALOG_CONSUMERS].sort(), `${record.identity}: the ledger still declares two consumers`);
  }

  assert.equal(result.status, 1, "a consumer the ledger never registered must fail the gate");
  assert.deepEqual(codes(report), ["STALE_EXCEPTION_CONSUMER"], "the refusal must name the consumer mechanism, not a generic failure");
  const named = diagnosticsFor(report, "STALE_EXCEPTION_CONSUMER");
  assert.deepEqual(identitiesOf(named), [CATALOG_MODULE_IDENTITY, CATALOG_BARREL_IDENTITY].sort(), "every exception reached through it must be named");
  for (const item of named) {
    assert.deepEqual(item.extra, [EXTRA_CATALOG_CONSUMER], `${item.identity}: the diagnostic must name the extra consumer`);
    assert.deepEqual(item.missing, [], `${item.identity}: the missing direction stays empty for an extra-only drift`);
  }
});

test("a probe that exits non-zero is EXCEPTION_PROBE_FAILED with the real exit code", () => {
  const exceptions = [CATALOG_MODULE_IDENTITY, CATALOG_BARREL_IDENTITY].map((identity) =>
    exceptionEntry(identity, { runtimeProbe: runtimeProbe({ argv: ["node", "-e", "process.exit(1)", "--"] }) }),
  );
  const { result, report } = run(buildCase("probe-exit", { exceptions }));

  assert.equal(result.status, 1);
  assert.deepEqual(codes(report), ["EXCEPTION_PROBE_FAILED"]);
  const named = diagnosticsFor(report, "EXCEPTION_PROBE_FAILED");
  assert.deepEqual(identitiesOf(named), [CATALOG_MODULE_IDENTITY, CATALOG_BARREL_IDENTITY].sort());
  for (const item of named) {
    assert.equal(item.exitCode, 1, "the refusal must carry the child's real exit code");
    assert.equal(item.expectExit, 0, "the refusal must carry the expected exit code");
  }
});

test("a probe that cannot finish inside its timeout is EXCEPTION_PROBE_FAILED", () => {
  const exceptions = [CATALOG_MODULE_IDENTITY].map((identity) =>
    exceptionEntry(identity, {
      runtimeProbe: runtimeProbe({ argv: ["node", "-e", "setTimeout(() => {}, 5000)", "--"], timeout: 100 }),
    }),
  );
  const { result, report } = run(buildCase("probe-timeout", { exceptions, identities: [CATALOG_MODULE_IDENTITY] }));

  assert.equal(result.status, 1);
  assert.deepEqual(codes(report), ["EXCEPTION_PROBE_FAILED"]);
  const [item] = diagnosticsFor(report, "EXCEPTION_PROBE_FAILED");
  assert.equal(item?.timedOut, true, "a killed probe must say it timed out");
  assert.equal(item?.timeoutMs, 100);
});

test("a probe whose expected exit code is wrong is EXCEPTION_PROBE_FAILED", () => {
  const exceptions = [CATALOG_MODULE_IDENTITY].map((identity) => exceptionEntry(identity, { runtimeProbe: runtimeProbe({ expectExit: 7 }) }));
  const { result, report } = run(buildCase("probe-expect-exit", { exceptions, identities: [CATALOG_MODULE_IDENTITY] }));

  assert.equal(result.status, 1);
  assert.deepEqual(codes(report), ["EXCEPTION_PROBE_FAILED"]);
  const [item] = diagnosticsFor(report, "EXCEPTION_PROBE_FAILED");
  assert.equal(item?.exitCode, 0, "the probe ran and exited 0");
  assert.equal(item?.expectExit, 7, "the refusal must name the expectation the ledger declared");
});

test("an identity the census no longer reports is still STALE_EXCEPTION", () => {
  const { result, report } = run(buildCase("identity-gone", { identities: [CATALOG_MODULE_IDENTITY] }));

  assert.equal(result.status, 1);
  assert.deepEqual(codes(report), ["STALE_EXCEPTION"], "identity disappearance keeps the pre-existing code");
  assert.deepEqual(identitiesOf(diagnosticsFor(report, "STALE_EXCEPTION")), [CATALOG_BARREL_IDENTITY]);
});

test("a shell string instead of an argv array is refused by the schema", () => {
  const exceptions = [
    exceptionEntry(CATALOG_MODULE_IDENTITY, {
      runtimeProbe: runtimeProbe({ argv: "node --input-type=module -e 'process.exit(0)'" }),
    }),
  ];
  const { result, report } = run(buildCase("shell-string", { exceptions, identities: [CATALOG_MODULE_IDENTITY] }));

  assert.equal(result.status, 1);
  assert.deepEqual(codes(report), ["REGISTRY_SCHEMA_INVALID"]);
  const [item] = diagnosticsFor(report, "REGISTRY_SCHEMA_INVALID");
  assert.match(item?.message ?? "", /runtimeProbe\.argv/u, "the refusal must name the field that is illegal");
  // No usable ledger means no audited exception, so no probe ran at all. The report must
  // distinguish "nothing was proven" from "everything passed" (#99 review N7): a reader who
  // only sees `total: 0` next to `ok: true` reads an empty set as a pass.
  assert.equal(report.probes?.ok, false, "an unrun probe set must never read as a pass");
  assert.equal(report.probes?.results.length, 0, "an invalid ledger executes no probe");
});

test("an exception without runtimeProbe is incomplete, never silently whitelisted", () => {
  // The fixture's default entry carries a probe, so removing it is the break under test.
  const exceptions = [exceptionEntry(CATALOG_MODULE_IDENTITY, { runtimeProbe: undefined })];
  const { result, report } = run(buildCase("no-probe", { exceptions, identities: [CATALOG_MODULE_IDENTITY] }));

  assert.equal(result.status, 1);
  assert.deepEqual(codes(report), ["REGISTRY_EXCEPTION_INCOMPLETE"]);
  const [item] = diagnosticsFor(report, "REGISTRY_EXCEPTION_INCOMPLETE");
  assert.deepEqual(item?.missing, ["runtimeProbe"], "the refusal must name the missing runtime evidence");
});

test("the report declares the legal-profile policy as enforced, not deferred (#102)", () => {
  const { report } = run(buildCase("legal-profile-policy"));

  // #99 shipped this as a declared gap with a `deferredTo: "S5"` pointer; #96 was
  // documentation-only, so that pointer was dangling. The policy now runs, and the report is
  // the place a reader can see it: enforced, naming the refusal code and the two derivations.
  const policy = report.policies?.legalProfileCheck;
  assert.equal(policy?.enforced, true, "the policy must be executed, never deferred to a closed ticket");
  assert.equal((policy as unknown as Record<string, unknown> | undefined)?.deferredTo, undefined, "no dangling pointer may survive");
  assert.equal(policy?.code, "NEW_PROFILE");
  assert.deepEqual(policy?.checkedCategories, ["public-contract", "vendor-parity"]);
  assert.ok((policy?.reason ?? "").length > 0, "the policy needs a reason a reader can audit");
});
