export type OutputMode = "inline" | "file-only";
export type JsonSchemaObject = Record<string, unknown>;
export type HostStepMonitorKind = "command" | "ci" | "gate";
export type HostStepState = "pending" | "running" | "done" | "cancelled" | "error";
export type HostStepVerdict = "pass" | "fail" | "inconclusive";

export interface HostStepFreshness {
	expectedRef: string;
	observedRef?: string;
	stale?: boolean;
}

/** Bounded, provider-agnostic status for a host-owned workflow monitor. */
export interface HostStepNode {
	version: 1;
	kind: "host-step";
	/** Explicit monitor category; never inferred from labels or commands. */
	monitorKind: HostStepMonitorKind;
	id: string;
	label: string;
	role?: string;
	provider?: string;
	state: HostStepState;
	verdict?: HostStepVerdict;
	reasonCode?: string;
	detail?: string;
	target?: string;
	freshness?: HostStepFreshness;
	reportPath?: string;
	exitCode?: number | null;
	updatedAt: number;
	deadlineAt?: number;
}
export type WorkflowScriptFailureKind = "validation" | "script" | "child" | "return-serialization" | "timeout" | "detached-child" | "runtime";
export interface WorkflowTerminalOutcome {
	state: "partial";
	reason: "budget_exhausted" | "timeout";
}
/**
 * Bounded, launch-declared workflow lane metadata. This is display and
 * triage information only; capability ceilings, authorization, and cleanup
 * safety remain owned by their existing enforcement and handoff paths.
 */
export type WorkflowLaneMode = "mutation" | "review" | "scout" | "gate";

export interface WorkflowLaneMetadata {
	version: 1;
	key: string;
	mode?: WorkflowLaneMode;
	sourceRef?: string;
	claims?: string[];
	outputPaths?: string[];
}
/**
 * Durable child evidence that can be handed to a read-only review after the
 * acceptance envelope itself was rejected. This never upgrades acceptance;
 * the enclosing ledger remains rejected and the child remains unsuccessful.
 */
export interface AcceptanceRecoveryMetadata {
	status: "available-for-review";
	reason: "acceptance-metadata-rejected";
	reportPath: string;
	reportHash: string;
}
export interface HerdrRemoteGitStatus {
	head?: string;
	branch?: string;
	dirty?: boolean;
}
/** A Herdr saved SSH machine resolved for one launch. `cwd` is the directory on that machine. */
export interface HerdrMachineReference {
	provider: "herdr";
	id: string;
	label?: string;
	target: string;
	session?: string;
	cwd: string;
}
export interface ExternalCliMachineStatus extends HerdrMachineReference {
	remoteGit?: HerdrRemoteGitStatus;
}
export interface ExternalCliCapabilities {
	stop: true;
	steer: false;
	resume: false;
	structuredOutput: false;
	toolEvents: false;
	supervisor: "unsupported";
	forkContext: false;
	extensionBindings: false;
}
export interface ExternalCliReceiptMetadata {
	adapter: { id: "external-cli" | "codex-exec" | "codex-exec-writer" | "claude-code" | "claude-code-writer" | "cursor-agent" | "cursor-agent-writer" | "grok-build"; version: 1; executionMode: "one-shot-stdin" | "one-shot-prompt-file" };
	capabilities: ExternalCliCapabilities;
	machine?: ExternalCliMachineStatus;
	safety?:
		| { sandbox: "read-only"; approvalPolicy: "never"; ephemeral: true }
		| { access: "workspace-write"; sandbox: "workspace-write"; approvalPolicy: "never"; ephemeral: true }
		| { permissionMode: "plan"; tools: "none"; mcp: "empty-strict"; settingSources: "none"; sessionPersistence: false }
		| { access: "read-only"; authentication: "existing-cli-required"; permissionMode: "plan"; tools: "none"; mcp: "empty-strict"; settingSources: "user"; userSettingsTrust: "required"; sessionPersistence: false }
		| { access: "workspace-write"; authentication: "existing-cli-required"; permissionMode: "acceptEdits"; tools: "Read,Write,Edit,Glob,Grep"; mcp: "empty-strict"; settingSources: "user"; userSettingsTrust: "required"; sessionPersistence: false }
		| { access: "read-only"; authentication: "cursor-api-key-or-existing-login"; mode: "ask"; sandbox: "enabled"; workspaceTrust: "existing-required"; sessionReuse: false }
		| { access: "workspace-write"; authentication: "cursor-api-key-or-existing-login"; mode: "print"; sandbox: "enabled"; workspaceTrust: "existing-required"; sessionReuse: false };
	outputArtifacts?: { stdoutPath?: string; stderrPath?: string; finalOutputPath?: string };
	handoff: { mode: "fresh" };
	supervisor: { mode: "unsupported"; reason: string };
	nonResumableReason: string;
}
// --- type projection: SingleResult (upstream src/shared/types.ts:1279-1396) ---
// The upstream declaration references 40+ sibling types (Message from
// @earendil-works/pi-ai, the acceptance ledger, every runner status), so the full
// slice cannot be carried without vendoring the whole 3131-line module plus a
// package this repository does not depend on. Every member below is copied
// verbatim from that upstream slice; none is invented, and the kernel never reads
// these fields at runtime because types are erased.
export interface SingleResult {
	index: number;
	workflowKey?: string;
	runId?: string;
	agent: string;
	task: string;
	sessionName?: string;
	context?: "fresh" | "fork";
	exitCode: number;
	processSignal?: string | null;
	detached?: boolean;
	detachedReason?: string;
	interrupted?: boolean;
	timedOut?: boolean;
	stopped?: boolean;
	error?: string;
	finalOutput?: string;
	outputMode?: OutputMode;
	savedOutputPath?: string;
	sessionFile?: string;
	model?: string;
	thinking?: string;
}
