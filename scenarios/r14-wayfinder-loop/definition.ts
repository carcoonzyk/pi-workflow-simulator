/**
 * R14 — wayfinder 循环载体（Aether#553）派发回放：共享定义。
 *
 * 目标是**原样字节**的 `.pi/workflows/wayfinder-loop.js`，args 与宿主对 Aether#552
 * 的真实派发一致。每条腿只改"子代理返回了什么"，从不改脚本。
 *
 * 这里钉的正是 pi-workflow-simulator 五张未固化缺陷票的失效面：
 *   #30 派生路径：报告绑定由唯一函数派生、按轮次不同、修复轮拿文件指针
 *   #31 判据锚点：散文提及/否定句/fenced 声明不触发路由
 *   #32 屏障：throw 与 {ok:false} 两种失败形状都归一为命名状态
 *   #33 形状与尾巴：task 永远是非空字符串；宿主 Output saved to 尾巴不影响判据
 *   #34 熔断身份：同 id 换 slug 不算同一缺陷；同 slug 两轮才 STALLED
 */
import assert from "node:assert/strict";
import type {
  CheckContext,
  InvariantCheck,
  ResultEntry,
  ScenarioDefinition,
} from "../../src/contracts/scenario.ts";
import { callOf, callSequence, reportOf, taskOf } from "../shared/evidence.ts";

export const AETHER = "/absolute/project/Workspace/gitea/github/AI/API/Aether";
export const TARGET = AETHER + "/.pi/workflows/wayfinder-loop.js";
/** 载体在作者时刻的摘要；脚本一改就是另一个目标，不许静默改锚。 */
export const TARGET_SHA256 = "7cde1786c3f1b79da46f058fc6868db5fb247fd831c13c85fc4791e91d70e7fb";

export const LANE = "/mnt/tmp/lanes/aether-552";
export const RUN_TAG = "pgclean-w2a-a552-v1";
export const EVROOT = "/mnt/tmp/tmp/a552";
export const KEY = "A0";

export const GATE = "bash scripts/test.sh -- test -p aether-gateway --lib storage_cleanup";
export const GATE_LEDGER = "bash scripts/guards/file_size_budget_guard.sh --check";

export const REVIEW_CMDS = [
  { cmd: "bash scripts/test.sh -- test -p aether-gateway --lib storage_cleanup -- --nocapture", timeout: 900 },
  { cmd: "bash scripts/guards/file_size_budget_guard.sh --check", timeout: 300 },
];

export const BRIEF = [
  "先读 Aether#552 正文全文与父票 #537 / 决议 #534 的收口评论。",
  "测试过滤词钉死 storage_cleanup（-p aether-gateway --lib storage_cleanup）。",
  "只做 HTTP 表面与权限矩阵：策略读写 / 容量总览 / 预览 / 任务中心 / 只读财务占用；不做自动调度、不做前端、不做物理回收。",
  "权限：只读面 admin:system:read，变更面 admin:system:admin，逐次后端校验；越权必须 403 且零副作用。",
  "旧 system_configs 清理键只在新区策未配置时作为 legacy 来源；旧 API 委托同一 service，禁第二套清理实现。",
  "执行必须消费不可变预览快照，不重算计划。",
  "system_routes.rs 已 1325 行，新 handler 必须下沉同级新模块（新文件 <500 行）。",
  "新增 Rust 测试会改 EXPECTED_EXECUTED_CASES / EXPECTED_SCHEDULED_CASES：只许按实测上调并附日志。",
];

export function args(overrides: Readonly<Record<string, unknown>> = {}) {
  return {
    runTag: RUN_TAG,
    session: {
      repoCwd: AETHER,
      integrationBranch: "local",
      retries: 1,
      reviewRounds: 2,
      evidenceRoot: EVROOT,
    },
    lanes: [
      {
        key: KEY,
        ref: "Aether#552",
        cwd: LANE,
        gateCmds: [GATE, GATE_LEDGER],
        reviewCmds: REVIEW_CMDS,
        reviewChecks: [
          "权限：只读面 admin:system:read，变更面 admin:system:admin，越权 403 且零副作用",
          "旧 system_configs 键只在未配置时作为 legacy 来源；旧 API 委托同一 service",
          "执行消费不可变预览快照而不是重算计划",
          "跨域保护：结算/钱包/支付/审计全列 digest 不变",
        ],
        workerBriefExtra: [...BRIEF],
      },
    ],
    ...overrides,
  } as Record<string, unknown>;
}

export function workKey(round = 0, attempt = 1): string {
  const base = "work-" + KEY + "-" + RUN_TAG + "-R" + round;
  return attempt > 1 ? base + "-r" + attempt : base;
}
export function reviewKey(round = 0): string {
  return "review-" + KEY + "-" + RUN_TAG + "-R" + round;
}
export function oracleKey(round = 0): string {
  return "oracle-" + KEY + "-" + RUN_TAG + "-R" + round;
}
/** 与载体的 reportPathFor 同口径：唯一派生，按轮次分文件。 */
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
    if (Object.prototype.hasOwnProperty.call(params, "model")) {
      assert.fail(call.key + " must not carry a model key");
    }
  }
}

export function taskOfCall(context: CheckContext, key: string): string {
  return taskOf(callOf(context.calls, key));
}
