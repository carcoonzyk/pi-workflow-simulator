/**
 * R15 — LivingMemory D1 交付循环载体（LivingMemory#130 / #166..#169）派发回放：共享定义。
 *
 * 目标是**原样字节**的 `LivingMemory/.pi/workflows/lm-delivery-loop.js`；args 与宿主对
 * LivingMemory#166 的真实派发同形。每条腿只改「子代理返回了什么」，从不改脚本。
 *
 * 这里钉的是 pi-workflow-simulator 五张未固化缺陷票的失效面：
 *   #30 派生路径：报告路径由唯一函数派生、按轮次分文件、修复轮拿文件指针
 *   #31 判据锚点：散文提及/否定句/fenced 声明不触发路由
 *   #32 屏障：throw 与 {ok:false} 两种失败形状都归一为命名状态
 *   #33 形状：task 永远是非空字符串；宿主 Output saved to 尾巴不影响判据
 *   #34 熔断身份：同 id 换 slug 不算同一机制；同 slug 两轮才 STALLED
 */
import assert from "node:assert/strict";
import type { CheckContext, InvariantCheck, ResultEntry, ScenarioDefinition } from "../../src/contracts/scenario.ts";
import { callOf, callSequence, reportOf, taskOf } from "../shared/evidence.ts";

export const REPO = "/absolute/project/Workspace/gitea/github/AI/Embed/LivingMemory";
export const TARGET = REPO + "/.pi/workflows/lm-delivery-loop.js";
/** 载体在作者时刻的摘要；脚本一改就是另一个目标，不许静默改锚。 */
export const TARGET_SHA256 = "e45a0329cde576af6cde5786b844c87eeab682002845af242a1025500b380960";

export const LANE = "/mnt/tmp/lanes/lm166";
export const RUN_TAG = "d1-v1";
export const EVROOT = "/mnt/tmp/evidence/r15";
export const KEY = "A0";

export const GATE = "cd backend && bash scripts/test.sh";
export const REVIEW_CMD = { cmd: "git -C . status --porcelain && git log --oneline -3", timeout: 120 };

export const BRIEF = [
  "只做 D1-A：确定性原始历史提取器（pi 会话文件为主原料，当前库只补源对账）。",
  "原始历史只可追加、可增量续接：稳定出处 + 内容哈希去重，禁改写既有行。",
  "旧 memories/beliefs/procedures/mental_models 不得作为生成内容输入。",
  "子代理独立会话必须整条排除；未知归属进对账区，不冒充 interactive。",
  "真实私人历史只可本地只读处理：提取器 LLM-free，禁止外发。",
];

export function args(overrides: Readonly<Record<string, unknown>> = {}) {
  return {
    runTag: RUN_TAG,
    session: { repoCwd: REPO, evidenceRoot: EVROOT, reviewRounds: 2 },
    lanes: [
      {
        key: KEY,
        ref: "LivingMemory#166",
        cwd: LANE,
        authorityPaths: [REPO + "/docs/subject-adoption.md"],
        gateCmds: [GATE, REVIEW_CMD.cmd],
        reviewCmds: [REVIEW_CMD],
        briefLines: [...BRIEF],
      },
    ],
    ...overrides,
  } as Record<string, unknown>;
}

export function workKey(round = 0): string {
  return "work-" + KEY + "-" + RUN_TAG + "-R" + round;
}
export function reviewKey(round = 0): string {
  return "review-" + KEY + "-" + RUN_TAG + "-R" + round;
}
export function fixKey(round = 1): string {
  return "fix-" + KEY + "-" + RUN_TAG + "-R" + round;
}
export function oracleKey(round = 0): string {
  return "oracle-" + KEY + "-" + RUN_TAG + "-R" + round;
}
/** 与载体 reportPathFor 同口径：唯一派生，按轮次分文件。 */
export function reportPath(stage: string, round: number): string {
  return EVROOT + "/" + KEY + "/reports/" + stage + "-round-" + round + ".md";
}

export function workerOk(round = 0, output = "施工完成，门禁全绿。"): ResultEntry {
  return {
    when: { key: workKey(round) },
    return: { ok: true, output, runId: "run-worker-" + round, outputReference: reportPath("work", round) },
  };
}
export function workerFails(round = 0, error = "门禁红了"): ResultEntry {
  return { when: { key: workKey(round) }, return: { ok: false, error } };
}
export function workerThrows(round = 0, message = "provider exploded"): ResultEntry {
  return { when: { key: workKey(round) }, throw: { name: "WorkflowChildError", message } };
}
export function fixOk(round = 1, output = "已按报告修复。"): ResultEntry {
  return {
    when: { key: fixKey(round) },
    return: { ok: true, output, runId: "run-worker-" + round, outputReference: reportPath("fix", round) },
  };
}
export function review(round: number, text: string): ResultEntry {
  return {
    when: { key: reviewKey(round) },
    return: { ok: true, output: text, runId: "run-review-" + round, outputReference: reportPath("review", round) },
  };
}
export function oracle(round: number, text: string): ResultEntry {
  return {
    when: { key: oracleKey(round) },
    return: { ok: true, output: text, runId: "run-oracle-" + round, outputReference: reportPath("oracle", round) },
  };
}

export function pass(extra: readonly string[] = []): string {
  return ["VERDICT: PASS", "CONTRADICTION: no", ...extra].join("\n");
}
export function fail(blockers: readonly string[], extra: readonly string[] = []): string {
  return ["VERDICT: FAIL", "CONTRADICTION: no", "BLOCKERS: " + blockers.length, ...blockers, ...extra].join("\n");
}
export function contradiction(blockers: readonly string[], line = "CONTRADICTION: yes"): string {
  return ["VERDICT: FAIL", line, "BLOCKERS: " + blockers.length, ...blockers].join("\n");
}

export interface LegInput {
  readonly name: string;
  readonly results: readonly ResultEntry[];
  readonly checks: Readonly<Record<string, InvariantCheck>>;
  readonly argsOverride?: Readonly<Record<string, unknown>>;
}

export function leg(input: LegInput): ScenarioDefinition {
  if (!input.name) assert.fail("a leg needs a name");
  return {
    target: { path: TARGET, sha256: TARGET_SHA256 },
    args: input.argsOverride ? input.argsOverride : args(),
    results: input.results,
    checks: input.checks,
    expect: { verdict: "PASS" },
  };
}

// ---- 共享只读断言 ---------------------------------------------------------------------

export function laneOf(result: CheckContext["result"]): Record<string, unknown> {
  const report = reportOf(result);
  const results = report["results"];
  if (!Array.isArray(results) || results.length !== 1) {
    assert.fail("exactly one lane result expected, saw " + JSON.stringify(results));
  }
  return results[0] as Record<string, unknown>;
}

export function statusOf(context: CheckContext): string {
  const status = laneOf(context.result)["status"];
  if (typeof status !== "string") assert.fail("lane.status must be a string, saw " + typeof status);
  return status;
}

export function keysOf(context: CheckContext): string[] {
  return context.calls.map((call) => call.key);
}

export function assertSequence(expected: readonly string[], context: CheckContext): void {
  const actual = callSequence(context.calls);
  const want = expected.map((key) => key + "@1");
  const same = actual.length === want.length && actual.every((k, i) => k === want[i]);
  if (!same) assert.fail("launch order must be " + JSON.stringify(want) + ", saw " + JSON.stringify(actual));
}

export function assertNoLaunch(prefix: string, context: CheckContext, why: string): void {
  const hit = keysOf(context).filter((k) => k === prefix || k.startsWith(prefix));
  if (hit.length > 0) assert.fail(why + " (unexpected launches: " + JSON.stringify(hit) + ")");
}

/** 每次派发都必须带非空字符串 task 与绝对 output 绑定（#33 形状面）。 */
export function everyDispatchShape(context: CheckContext): void {
  if (context.calls.length === 0) assert.fail("no dispatch was observed at all");
  for (const call of context.calls) {
    const params = call.params as Record<string, unknown>;
    const task = params["task"];
    if (typeof task !== "string") assert.fail(call.key + " dispatched a non-string task (" + typeof task + ")");
    if (task.trim().length === 0) assert.fail(call.key + " dispatched an empty task");
    const output = params["output"];
    if (typeof output !== "string") assert.fail(call.key + " must carry an output binding, saw " + typeof output);
    if (!output.startsWith("/")) assert.fail(call.key + " output binding must be absolute, saw " + output);
    if (Object.prototype.hasOwnProperty.call(params, "model")) assert.fail(call.key + " must not carry a model key");
  }
}

export function taskOfCall(context: CheckContext, key: string): string {
  return taskOf(callOf(context.calls, key));
}

export function paramsOfCall(context: CheckContext, key: string): Record<string, unknown> {
  return callOf(context.calls, key).params as Record<string, unknown>;
}
