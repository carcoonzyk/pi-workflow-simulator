/**
 * R8 - the review loop must terminate on its own (subagent-workflows#19).
 *
 * The defect leg runs the real `dist/parallel-chains.js` (its `reviewerTask()` has
 * a prose budget and no executable one). The bounded/unbounded targets under
 * `scenarios/r8/targets/` are **authored mechanism counterparts**: the original
 * script has no cap to freeze, so a verbatim replay is impossible by definition.
 * The unbounded form is not a ledger leg: it ends as SIMULATION_ERROR
 * (`unknown-call` runner fault) and therefore carries no behavioural verdict; it
 * is asserted in `test/scenario/r8-bounded-review.test.ts` instead.
 */
import type { LedgerIncident } from "../types.ts";
import { PARALLEL_CHAINS_DEFECT, R8_BOUNDED_TARGET, leg } from "./shared.ts";

export const R8: LedgerIncident = {
	id: "r8",
	slug: "unbounded-review-burns-rounds",
	title: "复核环没有可执行的终止：reviewer 可无限展开，票面第一项没判",
	corpus: "新增（2026-11-09 run `a40febef`，8 次里 4 次无可用裁决；来源工单 #19）",
	sourceIssue: "subagent-workflows#19",
	sourceIssueTitle: "reviewerTask 缺可执行的终止兜底与输出预算：散文规则不可执行，reviewer 可无限展开（4/8 次失效实测）",
	relatedIssues: ["pi-workflow-simulator#28", "subagent-workflows#23"],
	incident: "`reviewerTask()` 只有散文预算（「只做 1 处原子变异反证」「不要重复 worker 的全量门禁」），没有次数/时长/输出上限，也没有「到点必判」。`475-r2` 把同一条门禁跑了 12 次、变异还原 20 次、耗掉 60 分钟墙钟后被杀，票面第一条验收项仍未判定 —— 对载体而言「没有裁决」与「判失败」不可区分。",
	boundary: "缺陷腿跑上游冻结字节，断言它真的交给 reviewer 的提示词缺四要素（commit 核查 / 命令上限 / 到点必判 / LIE）。有界与无界两形态是作者写的机制对照脚本，不是原脚本逐字重放：原文没有可冻结的 cap。有界腿证明「持续 FAIL 会在第 3 轮以 ROUNDS_EXHAUSTED 收束并保留每轮证据」；无界形态只在测试里以 `unknown-call`（虚拟 watchdog，零墙钟）暴露为 SIMULATION_ERROR。",
	legs: [
		leg("defect-prompt-budget-missing", "defect", "scenarios/r8/defect-prompt-budget-missing.ts", PARALLEL_CHAINS_DEFECT, "VIOLATION", ["review-prompt-carries-executable-budget"]),
		leg("fix-bounded-rounds-exhausted", "fix", "scenarios/r8/fix-bounded-rounds-exhausted.ts", R8_BOUNDED_TARGET, "PASS"),
		leg("control-pass-first-round", "control", "scenarios/r8/control-pass-first-round.ts", R8_BOUNDED_TARGET, "PASS"),
	],
};
