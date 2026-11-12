/**
 * R9 - "the loop decides by a fenced machine block, not by prose" (LivingMemory P5 W5).
 *
 * The workflow under test is LivingMemory's `lm-p5-w5-loop.js`: preflight -> bounded
 * per-lane worker/reviewer loop -> merge -> combined audit. It is a **planning/施工**
 * orchestration, and its failure modes are the ones this repository already catalogued:
 *
 * - R1/R2 (delivery counted as success): a reviewer that returns a real PASS is a PASS,
 *   but `VERDICT: PASS` with blocker lines is an *incoherent* block - the loop must not
 *   read it as a green light (see `fake-pass.ts`).
 * - R7 (a quoted mention outranking the verdict line): the old carrier scanned the whole
 *   review text with `indexOf`, so a reviewer writing "无 MAP_CONTRADICTION: YES" pulled a
 *   real oracle for a contradiction that did not exist (`negated-contradiction.ts`).
 * - R8 (bounded rounds): the loop must stop on a repeated blocker set instead of burning
 *   another round on the same defect (`stall.ts`).
 *
 * Evidence boundary: every assertion here reads only what the target itself returned
 * (`report.lanes[]`, `report.status`) or what it handed a child (`call.params.task`).
 * Nothing here claims a real subagent constructed, reviewed, merged or audited anything.
 */
import assert from "node:assert/strict";
import type {
  CheckContext,
  InvariantCheck,
  ReproductionExpectation,
  ResultEntry,
  ScenarioDefinition,
  ScenarioTarget,
} from "../../src/contracts/scenario.ts";
import { callOf, callSequence, reportOf, taskOf } from "../shared/evidence.ts";

/** The workflow script under test, byte-identical to the file LivingMemory runs. */
export const R9_TARGET_PATH = "/absolute/project/Workspace/gitea/github/AI/Embed/LivingMemory/.pi/workflows/lm-p5-w5-loop.js";

/** Digest of the script at authoring time; a script edit is a different target, not a silent retarget. */
export const R9_TARGET_SHA256 = "e1a32e3694ac7da8c27d4766396246f99b5c72e8307eb53f204721809608a4a4";

const EVIDENCE = "/mnt/tmp/lanes/lm-p5-w5/evidence";

/** Lane specs, verbatim from the dispatch the host intends to run. */
export const R9_ARGS = {
  maxRounds: 3,
  preflight: { cwd: "/mnt/tmp/lanes/lm163" },
  lanes: [
    {
      id: "163",
      ticket: "LivingMemory#163",
      cwd: "/mnt/tmp/lanes/lm163",
      branch: "lane/lm163",
      briefPath: "/mnt/tmp/lanes/lm-p5-w5/brief-163.md",
      evidenceDir: `${EVIDENCE}/163`,
      reportBase: "/mnt/tmp/lanes/lm-p5-w5/reports/lane-163",
      gate: "cd backend && bash scripts/test.sh fmt && bash scripts/test.sh clippy && bash scripts/test.sh test && bash scripts/test.sh e2e",
    },
    {
      id: "160",
      ticket: "LivingMemory#160",
      cwd: "/mnt/tmp/lanes/lm160",
      branch: "lane/lm160",
      briefPath: "/mnt/tmp/lanes/lm-p5-w5/brief-160.md",
      evidenceDir: `${EVIDENCE}/160`,
      reportBase: "/mnt/tmp/lanes/lm-p5-w5/reports/lane-160",
      gate: "cd backend && bash scripts/test.sh fmt && bash scripts/test.sh clippy && bash scripts/test.sh test",
    },
  ],
  integrate: {
    cwd: "/mnt/tmp/lanes/lm-p5-w5-integrate",
    branch: "lane/p5-w5-integrate",
    order: ["163", "160"],
    gate: "cd backend && bash scripts/test.sh fmt && bash scripts/test.sh test",
    evidenceDir: `${EVIDENCE}/integrate`,
  },
  audit: { cwd: "/mnt/tmp/lanes/lm-p5-w5-integrate", reportPath: "/mnt/tmp/lanes/lm-p5-w5/reports/audit.md" },
} as const;

/** A preflight machine block; `STATE` is the only field the loop gates on. */
export function preflight(state: "READY" | "BLOCKED", reason = "worktrees clean, base 18bc2f5, snapshot db up"): string {
  return [
    "预检完成。",
    "",
    "=== PREFLIGHT ===",
    `STATE: ${state}`,
    "BASE: 18bc2f559ca6c9cd9ae7ab784bdc911ebaa604ec",
    `REASON: ${reason}`,
    "OVERLAP: NONE",
    "=== END PREFLIGHT ===",
  ].join("\n");
}

export interface LaneVerdictInput {
  readonly verdict: "PASS" | "FAIL";
  readonly blockers?: readonly string[];
  readonly contradiction?: "NONE" | "YES";
  /** Prose printed **before** the block; the loop must ignore it. */
  readonly preamble?: readonly string[];
  /** Prose printed **after** the block; the block is then no longer the last content. */
  readonly epilogue?: readonly string[];
  /** Omit the `BLOCKERS:` count line entirely (the count is optional in the contract). */
  readonly omitCount?: boolean;
  /** Override the printed count to force a mismatch. */
  readonly countOverride?: number;
}

/** A lane verdict block exactly as the reviewer prompt asks for it. */
export function laneVerdict(input: LaneVerdictInput): string {
  const blockers = input.blockers ?? [];
  const lines: string[] = [];
  for (const line of input.preamble ?? []) lines.push(line);
  lines.push("=== LANE VERDICT ===", `VERDICT: ${input.verdict}`);
  if (input.omitCount !== true) lines.push(`BLOCKERS: ${input.countOverride ?? blockers.length}`);
  blockers.forEach((blocker, index) => lines.push(`B${index + 1}: ${blocker}`));
  lines.push(`MAP_CONTRADICTION: ${input.contradiction ?? "NONE"}`, "=== END LANE VERDICT ===");
  for (const line of input.epilogue ?? []) lines.push(line);
  return lines.join("\n");
}

export function oracleRuling(cont: "YES" | "NO", body = "裁决：按票面 §3 走 UPSERT；被否决选项：先查后写（多一次读-写窗口）。"): string {
  return [body, "", "=== ORACLE RULING ===", `CONTINUE: ${cont}`, "=== END ORACLE RULING ==="].join("\n");
}

export function integrationBlock(state: "OK" | "GATE_RED" | "CONFLICT_STOP" = "OK"): string {
  return [
    "合流完成。",
    "",
    "=== INTEGRATION ===",
    `STATE: ${state}`,
    "PRE: 18bc2f559ca6c9cd9ae7ab784bdc911ebaa604ec",
    "POST: 0000000000000000000000000000000000000163",
    "E2E_REGISTRY: 32",
    "GATE: fmt=0 clippy=0 test=0 e2e=0",
    "=== END INTEGRATION ===",
  ].join("\n");
}

/** Workers only have to return a string; the loop never parses it. */
export function workerOutput(round: number): string {
  return [`Lane r${round} 施工完成。`, "提交: deadbeef", "门禁: fmt=0 clippy=0 test=0 e2e=0", "证据: /mnt/tmp/lanes/lm-p5-w5/evidence/"].join("\n");
}

export function target(): ScenarioTarget {
  return { path: R9_TARGET_PATH, sha256: R9_TARGET_SHA256 };
}

/** One launch result entry; a child that "returned" this text. */
export function childKey(key: string, output: string): ResultEntry {
  return { when: { key }, return: { ok: true, output } };
}

export interface R9ScenarioInput {
  readonly name: string;
  readonly args?: Readonly<Record<string, unknown>>;
  readonly results: readonly ResultEntry[];
  readonly checks: Readonly<Record<string, InvariantCheck>>;
  readonly expect?: ReproductionExpectation;
}

/** Assembles one leg; every leg shares target and args unless it overrides them. */
export function r9Scenario(input: R9ScenarioInput): ScenarioDefinition {
  return {
    target: target(),
    args: input.args ?? R9_ARGS,
    results: input.results,
    checks: input.checks,
    expect: input.expect ?? { verdict: "PASS" },
  };
}

/**
 * The reviewer/scout **native** report head (`role: reviewer` … `verdict:` / `blockers_count:`).
 *
 * Measured fact: 6/6 real reviewer reports and 2/2 scouts wrote this frontmatter, and none of
 * them wrote the fenced block the prompt asked for. The loop accepts it as the second machine
 * form, so a lane verdict is never lost to prompt non-compliance.
 */
export function frontmatterVerdict(input: {
  readonly role?: string;
  readonly verdict: "PASS" | "FAIL";
  readonly blockersCount?: number;
  readonly body?: readonly string[];
}): string {
  return [
    "---",
    `role: ${input.role ?? "reviewer"}`,
    "review_mode: per_ticket",
    `verdict: ${input.verdict}`,
    ...(input.blockersCount === undefined ? [] : [`blockers_count: ${input.blockersCount}`]),
    "cheating_detected: false",
    "intent_aligned: true",
    "---",
    "",
    ...(input.body ?? []),
  ].join("\n");
}

// ---- shared read-only assertions ----

export function statusOf(result: CheckContext["result"]): string {
  const status = reportOf(result)["status"];
  if (typeof status !== "string") assert.fail(`report.status must be a string, saw ${typeof status}`);
  return status;
}

export interface LaneRecord {
  readonly id: string;
  readonly status: string;
  readonly rounds: number;
  readonly verdict: string;
  readonly blockers: number;
  readonly oracleUsed: boolean;
  readonly history: readonly { readonly round: number; readonly verdict: string; readonly blockers: number }[];
}

export function laneOf(result: CheckContext["result"], id: string): LaneRecord {
  const lanes = reportOf(result)["lanes"];
  if (!Array.isArray(lanes)) assert.fail("report.lanes must be an array");
  const found = lanes.find((lane) => (lane as LaneRecord).id === id);
  if (found === undefined) assert.fail(`report.lanes carries no lane '${id}'`);
  return found as LaneRecord;
}

export function launchedKeys(calls: readonly { readonly key: string }[]): string[] {
  return calls.map((call) => call.key);
}

/** No launch whose key starts with `prefix` - the negative leg for oracle / round / merge. */
export function assertNoLaunch(prefix: string, context: CheckContext, why: string): void {
  const hit = launchedKeys(context.calls).filter((key) => key === prefix || key.startsWith(`${prefix}.`) || key.startsWith(`${prefix}-`));
  if (hit.length > 0) assert.fail(`${why} (unexpected launches: ${JSON.stringify(hit)})`);
}

/** The exact launch order; a reordering is a different run, not a detail. */
export function assertSequence(expected: readonly string[], context: CheckContext): void {
  const actual = callSequence(context.calls);
  const same = actual.length === expected.length && actual.every((key, index) => key === expected[index]);
  if (!same) assert.fail(`launch order must be ${JSON.stringify(expected)}, saw ${JSON.stringify(actual)}`);
}

/** The reviewer's verdict text reached the next worker verbatim (carry, not a paraphrase). */
export function assertCarried(context: CheckContext, workerKey: string, marker: string): void {
  const task = taskOf(callOf(context.calls, workerKey));
  if (!task.includes(marker)) {
    assert.fail(`${workerKey} must carry the previous reviewer text verbatim; missing ${JSON.stringify(marker)} in its task`);
  }
}
