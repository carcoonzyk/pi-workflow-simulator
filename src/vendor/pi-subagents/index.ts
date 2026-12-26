/**
 * Compatibility barrel for the vendored pi-subagents capability set.
 *
 * Upstream has no equivalent file: the workflow entry points live in
 * `src/workflows/scripted-workflow.ts` and are imported there by the extension
 * internals. This module is the single place downstream lanes import from, so
 * A1 (kernel), B (scenarios/reports) and A3 (differential) all bind to the same
 * bytes. It is declared as `role: "authored"` in `src/vendor/manifest/index.json`
 * because it has no upstream counterpart — it only re-exports.
 *
 * Nothing here reaches a real child: the kernel keeps its injected `launch`
 * boundary, and this barrel never imports an executor, a model client or a
 * worktree helper.
 */
export {
	assertWorkflowJsonValue,
	formatWorkflowJsonPreview,
	previewSimpleWorkflowRun,
	runWorkflowScript,
	validateWorkflowScript,
	WorkflowScriptError,
	workflowRunParamsFingerprint,
} from "./workflows/scripted-workflow.ts";
export type {
	RunWorkflowScriptOptions,
	SimpleWorkflowRunPreview,
	WorkflowChildSettledNotification,
	WorkflowChildSettledOutcome,
	WorkflowLanePlan,
	WorkflowLanePlanStage,
	WorkflowResolvedResumeReference,
	WorkflowScriptChildResult,
	WorkflowScriptResult,
	WorkflowScriptTraceEntry,
	WorkflowScriptValidationError,
	WorkflowScriptValidationOptions,
	WorkflowScriptValidationResult,
	WorkflowScriptValidationWarning,
	WorkflowSteerOptions,
	WorkflowSteerResult,
} from "./workflows/scripted-workflow.ts";
export { MAX_ARGS_BYTES, MAX_ARGS_DEPTH, MAX_ARGS_FIELDS, MAX_ARGS_ITEMS, normalizeWorkflowArgs } from "./workflows/workflow-resources.ts";
export type { WorkflowHostCommandParams, WorkflowHostCommandResult } from "./workflows/host-command.ts";
export type {
	AcceptanceRecoveryMetadata,
	ExternalCliReceiptMetadata,
	HostStepNode,
	SingleResult,
	WorkflowLaneMetadata,
	WorkflowScriptFailureKind,
	WorkflowTerminalOutcome,
} from "./shared/types.ts";
