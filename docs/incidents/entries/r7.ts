/**
 * R7 - the verdict line decides; a quoted mention does not (subagent-workflows#42).
 *
 * Newly captured during pi-workflow-simulator's own build (run
 * `30a93162-fee4-49cc-9e81-6d6fb8482bbe`), so it is not in the first-batch corpus.
 * The defect is the shipped artefact's full-text verdict scan; the fix leg is an
 * authored counterfactual, because #42 is still open upstream.
 */
import type { LedgerIncident } from "../types.ts";
import { PIPELINE_LANES_DEFECT, PIPELINE_LANES_FIX, leg } from "./shared.ts";

export const R7: LedgerIncident = {
	id: "r7",
	slug: "quoted-verdict-fails-a-pass",
	title: "合流误判：reviewer 正文引用他处的字面 VERDICT: FAIL 被当成双裁决",
	corpus: "新增（2026-11-09 run `30a93162`；不在首批 corpus，来源工单 #42）",
	sourceIssue: "subagent-workflows#42",
	sourceIssueTitle: "pipeline-lanes 合流误判：reviewer 引用他处的字面 VERDICT: FAIL 被当成双裁决",
	relatedIssues: ["subagent-workflows#39", "pi-workflow-simulator#19"],
	incident: "载体用 `PASS_RE.test(text) && !FAIL_RE.test(text)` 扫**全文**。lane `b4` 的 reviewer 首行是 `VERDICT: PASS`（`blockers_count: 0`），但在建议里引用了别人的期望裁决 `VERDICT: FAIL`（一条负控腿的夹具约定），于是载体返回 `FAIL_OR_MISSING / 双裁决`：一个真实 PASS 被静默判失败，宿主只能靠人读 frontmatter 纠正。",
	boundary: "断言对象是载体自己返回的 `report.lanes[]` 与它交给 reviewer 的 `task` 文本。缺陷腿跑上游冻结字节；修复/对照腿跑本仓作者写的反事实补丁（#42 未修），故只证明「按裁决行判定能区分这四种形态」，不证明上游已修。",
	legs: [
		leg("defect-verdict-quoted-fail", "defect", "scenarios/r7/defect-verdict-quoted-fail.ts", PIPELINE_LANES_DEFECT, "VIOLATION", ["verdict-line-outranks-quoted-mentions"]),
		leg("fix-verdict-line-only", "fix", "scenarios/r7/fix-verdict-line-only.ts", PIPELINE_LANES_FIX, "PASS"),
		leg("control-quoted-pass", "control", "scenarios/r7/control-quoted-pass.ts", PIPELINE_LANES_FIX, "PASS"),
		leg("control-conflicting-lines", "control", "scenarios/r7/control-conflicting-lines.ts", PIPELINE_LANES_FIX, "PASS"),
		leg("control-decorated-verdict-line", "control", "scenarios/r7/control-decorated-verdict-line.ts", PIPELINE_LANES_FIX, "PASS"),
		leg("control-missing-verdict", "control", "scenarios/r7/control-missing-verdict.ts", PIPELINE_LANES_FIX, "PASS"),
	],
};
