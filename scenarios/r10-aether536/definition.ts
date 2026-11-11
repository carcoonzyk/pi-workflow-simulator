/**
 * R10 - Aether#528 地图 W0（Aether#536）的 governed-lane 载体回放。
 *
 * 载体是仓内已治理的 `.pi/workflows/governed-lane.js`（Aether#527 ADR）：
 *   worker = 施工 + 全量门禁唯一执行者；reviewer = 定向实测 + 关键变异抽查 + 凭证验伪；
 *   lane 之间是串行硬屏障（前一条不绿，后续不派）；修复轮有界（reviewRounds）。
 *
 * 本目录只钉"宿主这次真要派发的那份 args 在载体里的行为"，不重造载体：
 * 目标脚本字节不变，args 原样记录，断言只读目标自己的返回值与它交给子代理的 params。
 *
 * 与 pi-workflow-simulator#30/#31/#32/#33 的关系（尚未固化的模拟器风险）：
 *   #30 报告路径派生 -> 本载体不读任何报告文件，N/A；
 *   #31 includes 判词  -> 本载体没有条件路由，N/A；
 *   #32 子失败是 throw -> worker-fails-barrier 腿故意用 throw 建模，
 *       证明 safeRun 的 catch 之后屏障仍然生效（不是死代码）；
 *   #33 task 形状/宿主尾巴 -> 本载体只做子串匹配、不用 endsWith，task 恒为非空字符串。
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
import { callSequence, reportOf } from "../shared/evidence.ts";

/** 被回放的载体：仓内已治理工作流，字节原样。 */
export const R10_TARGET_PATH =
  "/absolute/project/Workspace/gitea/github/AI/API/Aether/.pi/workflows/governed-lane.js";

/** 载体摘要（authoring 时实测）；载体一改就是另一个目标，不是静默重定向。 */
export const R10_TARGET_SHA256 = "d33598248cacc333a57769dc98cf3e42e7d339e170d8a51e990c5e6726a9f64d";

const AETHER = "/absolute/project/Workspace/gitea/github/AI/API/Aether";
export const LANE_536 = "/mnt/tmp/lanes/governed-lane";

const GATE_536 = [
  "bash scripts/test.sh -- test -p aether-data-postgres --lib financial_protection",
  "bash scripts/test.sh -- test -p aether-data-postgres --lib usage::tests",
  "bash scripts/guards/file_size_budget_guard.sh --check",
];

const REVIEW_536 = [
  {
    cmd: "bash scripts/test.sh -- test -p aether-data-postgres --lib financial_protection -- --nocapture",
    timeout: 900,
  },
  {
    cmd: "bash scripts/test.sh -- test -p aether-data-postgres --lib usage::tests::mutation_tests_02 -- --nocapture",
    timeout: 900,
  },
];

const CHECKS_536 = [
  "records 路径不再发出 DELETE FROM usage；usage 行数与结算快照数在清理前后逐项不变",
  "usage_http_audits / usage_routing_snapshots 按 log_cutoff 减少，preview 计数与执行同源",
  "新迁移把 usage_settlement_snapshots_request_id_fkey 由 CASCADE 改为 RESTRICT，历史 migration 未被改写",
];

/** 宿主这次真正要派发的 args（单 lane）。 */
export const R10_ARGS = {
  runTag: "pgclean-w0-a536-v1",
  session: { repoCwd: AETHER, integrationBranch: "local", retries: 2, reviewRounds: 2 },
  lanes: [
    {
      key: "W0",
      ref: "Aether#536",
      cwd: LANE_536,
      gateCmds: GATE_536,
      reviewCmds: REVIEW_536,
      reviewChecks: CHECKS_536,
      workerBriefExtra:
        "先读 Wayfinder、Aether#536 全部评论（含 Host ADR）与 #533；先证明旧 records 级联风险，再最小迁移。",
    },
  ],
};

/** 屏障腿专用：两条 lane，用来判定"前一条不绿，后续不派"。 */
export const R10_BARRIER_ARGS = {
  runTag: "pgclean-barrier-probe",
  session: { repoCwd: AETHER, integrationBranch: "local", retries: 2, reviewRounds: 2 },
  lanes: [
    R10_ARGS.lanes[0],
    {
      key: "W1",
      ref: "Aether#538",
      cwd: "/mnt/tmp/lanes/aether-538",
      gateCmds: ["bash scripts/guards/file_size_budget_guard.sh --check"],
      reviewCmds: ["bash scripts/guards/file_size_budget_guard.sh --check"],
      reviewChecks: ["容量策略与租约底座"],
      workerBriefExtra: "W1 只有在 W0 绿之后才允许被派发。",
    },
  ],
};

export const WORKER_KEY = "work-W0-pgclean-w0-a536-v1";
export const REVIEW_KEY = "review-W0-pgclean-w0-a536-v1";
/** 屏障腿用的是另一个 runTag，key 随之不同（载体把 runTag 拼进 key）。 */
export const BARRIER_WORKER_KEY = "work-W0-pgclean-barrier-probe";

export function workerOutput(round = 1): string {
  return [
    "Aether#536 施工完成（第 " + round + " 轮）。",
    "提交: deadbeef",
    "门禁: test=0 ledger=0 run_all=0",
    "证据: /mnt/tmp/tmp/a536/gate/",
  ].join("\n");
}

/** reviewer 稳定回裸文本 VERDICT 行；载体只认这一行。 */
export function reviewerOutput(verdict: "PASS" | "FAIL", blockers: readonly string[] = []): string {
  const lines = ["VERDICT: " + verdict];
  blockers.forEach((blocker, index) => lines.push("B" + (index + 1) + ": " + blocker));
  lines.push("evidence_authentic: true", "intent_aligned: true");
  return lines.join("\n");
}

export function childOk(key: string, output: string): ResultEntry {
  return { when: { key }, return: { ok: true, output } };
}

export function childThrows(key: string, message: string): ResultEntry {
  return { when: { key }, throw: { name: "Error", message } };
}

export function target(): ScenarioTarget {
  return { path: R10_TARGET_PATH, sha256: R10_TARGET_SHA256 };
}

export interface R10ScenarioInput {
  readonly name: string;
  readonly args?: Readonly<Record<string, unknown>>;
  readonly results: readonly ResultEntry[];
  readonly checks: Readonly<Record<string, InvariantCheck>>;
  readonly expect?: ReproductionExpectation;
}

export function r10Scenario(input: R10ScenarioInput): ScenarioDefinition {
  return {
    target: target(),
    args: input.args ?? R10_ARGS,
    results: input.results,
    checks: input.checks,
    expect: input.expect ?? { verdict: "PASS" },
  };
}

// ---- shared read-only assertions ----

export function report(ctx: CheckContext): Record<string, unknown> {
  return reportOf(ctx.result);
}

export function laneResult(ctx: CheckContext, index = 0): Record<string, unknown> {
  const results = report(ctx)["results"];
  if (!Array.isArray(results)) assert.fail("report.results must be an array");
  const found = results[index];
  if (found === undefined) assert.fail("report.results carries no entry at index " + index);
  if (found === null || typeof found !== "object") {
    assert.fail("report.results[" + index + "] must be an object");
  }
  return found as Record<string, unknown>;
}

export function assertSequence(expected: readonly string[], ctx: CheckContext): void {
  const actual = callSequence(ctx.calls);
  const same = actual.length === expected.length && actual.every((key, i) => key === expected[i]);
  if (!same) {
    assert.fail("launch order must be " + JSON.stringify(expected) + ", saw " + JSON.stringify(actual));
  }
}

export function assertNoLaunchMatching(
  test: (key: string) => boolean,
  ctx: CheckContext,
  why: string,
): void {
  const hit = ctx.calls.map((call) => call.key).filter(test);
  if (hit.length > 0) assert.fail(why + " (unexpected launches: " + JSON.stringify(hit) + ")");
}

export function taskOfCall(ctx: CheckContext, key: string): string {
  const call = ctx.calls.find((candidate) => candidate.key === key);
  if (call === undefined) {
    assert.fail("no actual launch for " + key + "; saw " + JSON.stringify(callSequence(ctx.calls)));
  }
  const task = call.params["task"];
  if (typeof task !== "string") assert.fail("the launch for '" + key + "' carried no task text");
  return task;
}
