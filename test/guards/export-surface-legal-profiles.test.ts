import test, { after } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";

import {
  PROFILES,
  cleanup,
  codes,
  diagnosticsFor,
  expectReport,
  makeSandboxRoot,
  runEntry,
  workspace,
} from "../fixtures/export-surface/harness.ts";
import { contractEntry, writeRegistry } from "../fixtures/export-surface/ledger.ts";
import { SURFACE_IDENTITY, VENDOR_IDENTITY, writeConsumerProject, writeConsumerReplay } from "../fixtures/export-surface/consumer-roots.ts";

/**
 * Legal-profile teeth (pi-workflow-simulator#102).
 *
 * Until this ticket \`policies.legalProfileCheck\` was \`enforced: false\` with a
 * \`deferredTo: "S5"\` pointer at a closed documentation ticket: the two legal categories
 * (\`public-contract\`, \`vendor-parity\`) skipped the \`profilesBeyond\` check entirely, so a
 * reviewed single-profile identity could quietly grow into the other profile while staying
 * "legal". The policy is now executed, and each claim is broken from the outside:
 *
 * 1. a legal identity reported in a profile the ledger did not review is \`NEW_PROFILE\`
 *    carrying identity / beyond / declared / classification, in **both** legal categories;
 * 2. an entry (contract) or a derivation rule (vendor prefix) that declares no profiles is a
 *    schema refusal naming the field, so the check cannot be defeated by omission;
 * 3. a covered profile set stays a clean legal pass - the check must not tax legal classes
 *    into actionable ones;
 * 4. the machine report states the policy is enforced, names both derivation paths, and
 *    carries no pointer at a closed ticket.
 */
const SANDBOX = makeSandboxRoot("export-surface-legal-profiles");
after(() => cleanup(SANDBOX));

const VENDOR_PREFIX = "src/vendor/pi-subagents/";

interface CaseSpec {
  readonly defaultIdentities?: readonly string[];
  readonly productionIdentities?: readonly string[];
  readonly contractEntries?: readonly Record<string, unknown>[];
  readonly vendorParity?: readonly Record<string, unknown>[];
  readonly exceptions?: readonly Record<string, unknown>[];
}

interface Case {
  readonly root: string;
  readonly replayDir: string;
  readonly reportPath: string;
}

function buildCase(name: string, spec: CaseSpec = {}): Case {
  const root = workspace(SANDBOX, name);
  writeConsumerProject(root);
  const replayDir = writeConsumerReplay(root, {
    default: spec.defaultIdentities,
    production: spec.productionIdentities,
  });
  writeRegistry(root, {
    exceptionEntries: spec.exceptions ?? [],
    contractEntries: spec.contractEntries ?? [],
    ...(spec.vendorParity === undefined ? {} : { vendorParity: spec.vendorParity }),
  });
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

function vendorRule(overrides: Readonly<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    modulePrefix: VENDOR_PREFIX,
    evidence: ["docs/decisions/ADR-001-vendoring.md:23 vendored files are copied verbatim"],
    reviewTrigger: "upstream pi-subagents version/commit changes",
    profiles: [...PROFILES],
    ...overrides,
  };
}

test("a public-contract entry without profiles is REGISTRY_SCHEMA_INVALID naming the field", () => {
  const { result, report } = run(
    buildCase("contract-no-profiles", {
      defaultIdentities: [SURFACE_IDENTITY],
      productionIdentities: [SURFACE_IDENTITY],
      contractEntries: [contractEntry(SURFACE_IDENTITY, { profiles: undefined })],
      exceptions: [],
    }),
  );

  assert.equal(result.status, 1);
  const named = diagnosticsFor(report, "REGISTRY_SCHEMA_INVALID").find((item) => /profiles/u.test(item.message));
  assert.ok(named !== undefined, "the refusal must name the missing profiles field");
  assert.equal(named?.identity, SURFACE_IDENTITY);
});

test("a vendor-parity rule without profiles is REGISTRY_SCHEMA_INVALID naming the derivation rule", () => {
  const { result, report } = run(
    buildCase("vendor-no-profiles", {
      defaultIdentities: [VENDOR_IDENTITY],
      productionIdentities: [VENDOR_IDENTITY],
      vendorParity: [vendorRule({ profiles: undefined })],
      exceptions: [],
    }),
  );

  assert.equal(result.status, 1);
  const named = diagnosticsFor(report, "REGISTRY_SCHEMA_INVALID").find((item) => /vendorParity\.profiles/u.test(item.message));
  assert.ok(named !== undefined, "the refusal must name the vendor derivation rule that lacks profiles");
});

test("a contract identity reported in an unreviewed profile is a named NEW_PROFILE, not a legal pass", () => {
  const { result, report } = run(
    buildCase("contract-profile-beyond", {
      defaultIdentities: [SURFACE_IDENTITY],
      productionIdentities: [SURFACE_IDENTITY],
      contractEntries: [contractEntry(SURFACE_IDENTITY, { profiles: ["production"] })],
      exceptions: [],
    }),
  );

  assert.equal(result.status, 1, "an unreviewed profile must fail the gate");
  assert.deepEqual(codes(report), ["NEW_PROFILE"], "the refusal must be the profile mechanism, not a generic failure");
  const [named] = diagnosticsFor(report, "NEW_PROFILE");
  assert.equal(named?.identity, SURFACE_IDENTITY, "the diagnostic must name the identity");
  assert.deepEqual(named?.profiles, ["default"], "the diagnostic must name the profile that went beyond the declaration");
  assert.deepEqual(named?.declared, ["production"], "the diagnostic must name what the ledger declared");
  assert.equal(named?.classification, "public-contract", "the diagnostic must name the legal category it refused");
  assert.equal(report.summary.newProfile, 1);
  assert.equal(report.summary.legal, 0, "an unreviewed profile is not counted as legal");
});

test("a vendor identity reported in an unreviewed profile is a named NEW_PROFILE too", () => {
  const { result, report } = run(
    buildCase("vendor-profile-beyond", {
      defaultIdentities: [VENDOR_IDENTITY],
      productionIdentities: [VENDOR_IDENTITY],
      vendorParity: [vendorRule({ profiles: ["production"] })],
      exceptions: [],
    }),
  );

  assert.equal(result.status, 1);
  assert.deepEqual(codes(report), ["NEW_PROFILE"]);
  const [named] = diagnosticsFor(report, "NEW_PROFILE");
  assert.equal(named?.identity, VENDOR_IDENTITY);
  assert.deepEqual(named?.profiles, ["default"]);
  assert.deepEqual(named?.declared, ["production"]);
  assert.equal(named?.classification, "vendor-parity");
  assert.equal(report.summary.newProfile, 1);
  assert.equal(report.summary.legal, 0);
});

test("a legal identity whose declared profiles cover the census stays legal and clean", () => {
  const { result, report } = run(
    buildCase("legal-covered", {
      defaultIdentities: [SURFACE_IDENTITY, VENDOR_IDENTITY],
      productionIdentities: [SURFACE_IDENTITY, VENDOR_IDENTITY],
      contractEntries: [contractEntry(SURFACE_IDENTITY, { profiles: [...PROFILES] })],
      vendorParity: [vendorRule()],
      exceptions: [],
    }),
  );

  assert.deepEqual(codes(report), [], "a covered profile set is a clean pass");
  assert.equal(result.status, 0);
  assert.equal(report.summary.legal, 2, "both legal categories are legal when their profiles are reviewed");
  assert.equal(report.summary.newProfile, 0);
});

test("the report declares legalProfileCheck enforced, with the two derivation paths and no closed-ticket pointer", () => {
  const { report } = run(buildCase("policy-reported"));

  const policy = report.policies?.legalProfileCheck;
  assert.equal(policy?.enforced, true, "the policy must be enforced, not deferred");
  assert.equal((policy as unknown as Record<string, unknown> | undefined)?.deferredTo, undefined, "no pointer at a closed ticket may survive");
  assert.equal(policy?.code, "NEW_PROFILE");
  assert.deepEqual(policy?.checkedCategories, ["public-contract", "vendor-parity"]);
  assert.match(policy?.derivation["public-contract"] ?? "", /public-contract\.json#entries\[\]\.profiles/u);
  assert.match(policy?.derivation["vendor-parity"] ?? "", /manifest\.json#vendorParity\[\]\.profiles/u);
  assert.ok((policy?.reason ?? "").length > 0, "the policy needs a reason a reader can audit");
});
