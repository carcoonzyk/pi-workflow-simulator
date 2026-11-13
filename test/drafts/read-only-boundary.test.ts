import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { runCli } from "../../src/cli/index.ts";
import { runValidateCli } from "../../src/cli/validate.ts";
import { loadJsonScenario } from "../../src/scenario/json/index.ts";
import { writeDraftScenario } from "../../src/drafts/index.ts";
import { PINNED_NOW, PINNED_RUN_ID, makeV2Fixture } from "../report/v2-fixtures.ts";
import { draftBytes, sha256 } from "./fixtures.ts";

/**
 * The read-only boundary (ticket #60 ruling 2; lifecycle #40 Q6 "simulate_workflow
 * 永远只读"; identity #42 section 2 "运行中磁盘变化只影响下一次运行").
 *
 * The simulator is not allowed to reach the draft writer: `validate` and `run`
 * must leave the scenario file's **bytes and mtime** exactly as they found them.
 * "It did not report an error" is not evidence, so this leg compares the sha256
 * of the file and its nanosecond mtime across both commands.
 */
const SILENT = { write: () => undefined, writeError: () => undefined };
const DRAFT_RELATIVE = "scenarios/drafts/pi-workflow-simulator#60/20260101T000000000Z-0a0a0a0a/single.scenario.json";

interface Fingerprint {
  readonly sha256: string;
  readonly size: number;
  readonly mtimeNs: bigint;
  readonly ino: bigint;
}

function fingerprint(path: string): Fingerprint {
  const stat = statSync(path, { bigint: true });
  return { sha256: sha256(readFileSync(path)), size: Number(stat.size), mtimeNs: stat.mtimeNs, ino: stat.ino };
}

/** The production `validate` entry: `runCli` refuses to simulate it by design. */
async function validate(fixture: ReturnType<typeof makeV2Fixture>, scenarioPath: string) {
  return runValidateCli({
    argv: ["validate", scenarioPath, "--cwd", fixture.base.cwd],
    packageRoot: fixture.packageRoot,
    io: SILENT,
  });
}

async function cli(fixture: ReturnType<typeof makeV2Fixture>, argv: readonly string[]) {
  return runCli({
    argv,
    env: {},
    homeDir: fixture.base.homeDir,
    runId: PINNED_RUN_ID,
    now: PINNED_NOW,
    packageRoot: fixture.packageRoot,
    io: SILENT,
  });
}

test("validate and run leave the draft's bytes and mtime untouched", async () => {
  const fixture = makeV2Fixture();
  try {
    const bytes = draftBytes(fixture.base.single());
    const written = writeDraftScenario(
      { draftsRoot: join(fixture.packageRoot, "scenarios", "drafts"), incident: "pi-workflow-simulator#60", session: "20260101T000000000Z-0a0a0a0a", name: "single" },
      bytes,
    );
    assert.equal(written.ok, true);
    if (!written.ok) return;
    const scenarioPath = written.receipt.path;
    assert.equal(scenarioPath, join(fixture.packageRoot, DRAFT_RELATIVE));
    const before = fingerprint(scenarioPath);

    const validated = await validate(fixture, scenarioPath);
    assert.equal(validated.exitCode, 0, "the draft is a valid document");

    const ran = await cli(fixture, ["run", scenarioPath, "--cwd", fixture.base.cwd]);
    assert.equal(ran.exitCode, 0);
    assert.equal(ran.outcome?.verdict, "PASS", "the run really simulated the draft, so the mtime comparison is not vacuous");
    const artifacts = readdirSync(join(fixture.base.cwd, "artifacts", "runs"), { recursive: true }) as string[];
    assert.ok(artifacts.length > 0, "a run that wrote no evidence proves nothing about its read-only-ness");

    const after = fingerprint(scenarioPath);
    assert.equal(after.sha256, before.sha256, "the scenario bytes must be identical after validate+run");
    assert.equal(after.size, before.size);
    assert.equal(after.mtimeNs, before.mtimeNs, "not even a rewrite with identical bytes is allowed");
    assert.equal(after.ino, before.ino);
  } finally {
    fixture.dispose();
  }
});

test("the same path is re-read on the next turn, so a new byte becomes the new identity", async () => {
  const fixture = makeV2Fixture();
  try {
    const location = { draftsRoot: join(fixture.packageRoot, "scenarios", "drafts"), incident: "pi-workflow-simulator#60", session: "turn-2", name: "single" };
    const firstBytes = draftBytes(fixture.base.single());
    const first = writeDraftScenario(location, firstBytes);
    assert.equal(first.ok, true);
    if (!first.ok) return;
    const firstIdentity = loadJsonScenario({ path: first.receipt.path });
    assert.equal(firstIdentity.ok, true);
    if (!firstIdentity.ok) return;
    assert.equal(firstIdentity.scenario.identity.sha256, first.receipt.sha256, "the writer's digest is the loader's digest");

    const secondBytes = draftBytes(fixture.base.single({ meta: { family: "workflow-closeout", name: "single-case", title: "Second turn" } }));
    const second = writeDraftScenario(location, secondBytes);
    assert.equal(second.ok, true);
    if (!second.ok) return;
    assert.equal(second.receipt.mode, "updated");

    const afterIdentity = loadJsonScenario({ path: second.receipt.path });
    assert.equal(afterIdentity.ok, true);
    if (!afterIdentity.ok) return;
    assert.notEqual(afterIdentity.scenario.identity.sha256, firstIdentity.scenario.identity.sha256, "two turns, two identities");
    assert.equal(afterIdentity.scenario.identity.sha256, second.receipt.sha256);
    assert.equal(afterIdentity.scenario.document.meta.title, "Second turn", "the loader read the bytes the writer just replaced");

    // The run after the edit uses the new bytes, and still writes nothing back.
    const before = fingerprint(second.receipt.path);
    const ran = await cli(fixture, ["run", second.receipt.path, "--cwd", fixture.base.cwd]);
    assert.equal(ran.exitCode, 0);
    assert.equal(ran.outcome?.scenarioIdentity?.sha256, second.receipt.sha256, "the report quotes the second turn's identity");
    assert.equal(fingerprint(second.receipt.path).mtimeNs, before.mtimeNs);
  } finally {
    fixture.dispose();
  }
});
