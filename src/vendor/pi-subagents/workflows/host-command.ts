import * as path from "node:path";

const MAX_COMMAND_BYTES = 16 * 1024;
const MAX_OUTPUT_PATH_BYTES = 240;
const MAX_CAPTURE_BYTES = 1024 * 1024;
const MAX_PREVIEW_BYTES = 4 * 1024;
const MAX_TIMEOUT_MS = 24 * 60 * 60 * 1000;
export interface WorkflowHostCommandParams {
	kind: "command";
	command: string;
	timeoutMs: number;
	output?: string;
	role?: "ci" | "gate";
	provider?: string;
}

export interface WorkflowHostCommandResult {
	key: string;
	kind: "command";
	ok: boolean;
	state: "passed" | "failed" | "timed-out" | "stopped";
	exitCode: number | null;
	stdout: string;
	stderr: string;
	outputPath: string;
	durationMs: number;
	error?: string;
}
function byteLength(value: string): number {
	return Buffer.byteLength(value, "utf8");
}
export function normalizeWorkflowHostCommandParams(value: unknown, label = "runs.host params"): WorkflowHostCommandParams {
	if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${label} must be an object.`);
	const params = value as Record<string, unknown>;
	const unknownFields = Object.keys(params).filter((field) => !["kind", "command", "timeoutMs", "output", "role", "provider"].includes(field));
	if (unknownFields.length) {
		const cwdHint = unknownFields.includes("cwd")
			? " The host step does not accept per-step cwd; commands and relative output paths use the workflow cwd. Set cwd on the outer subagent request, or put a trusted directory change in command (for example, 'cd /path/to/worktree && npm test')."
			: "";
		throw new Error(`${label} has unsupported fields: ${unknownFields.join(", ")}.${cwdHint}`);
	}
	if (params.kind !== "command") throw new Error(`${label}.kind must be 'command'.`);
	if (typeof params.command !== "string" || !params.command.trim()) throw new Error(`${label}.command must be a non-empty string.`);
	const command = params.command.trim();
	if (byteLength(command) > MAX_COMMAND_BYTES || /[\u0000]/.test(command)) throw new Error(`${label}.command exceeds the ${MAX_COMMAND_BYTES}-byte limit or contains NUL.`);
	if (typeof params.timeoutMs !== "number" || !Number.isInteger(params.timeoutMs) || params.timeoutMs < 1 || params.timeoutMs > MAX_TIMEOUT_MS) throw new Error(`${label}.timeoutMs must be an integer from 1 to ${MAX_TIMEOUT_MS}.`);
	let output: string | undefined;
	if (params.output !== undefined) {
		if (typeof params.output !== "string" || !params.output.trim()) throw new Error(`${label}.output must be a non-empty relative path.`);
		output = params.output.trim();
		if (path.isAbsolute(output) || output.split(/[\\/]/).includes("..") || /[\u0000-\u001f\u007f]/.test(output) || byteLength(output) > MAX_OUTPUT_PATH_BYTES) throw new Error(`${label}.output must be a bounded relative path without traversal or control characters.`);
	}
	if (params.role !== undefined && params.role !== "ci" && params.role !== "gate") throw new Error(`${label}.role must be 'ci' or 'gate'.`);
	let provider: string | undefined;
	if (params.provider !== undefined) {
		if (typeof params.provider !== "string" || !params.provider.trim() || /[\r\n\u0000]/.test(params.provider) || byteLength(params.provider.trim()) > 64) throw new Error(`${label}.provider must be a non-empty single-line string of at most 64 bytes.`);
		provider = params.provider.trim();
	}
	return {
		kind: "command",
		command,
		timeoutMs: params.timeoutMs,
		...(output ? { output } : {}),
		...(params.role ? { role: params.role } : {}),
		...(provider ? { provider } : {}),
	};
}
