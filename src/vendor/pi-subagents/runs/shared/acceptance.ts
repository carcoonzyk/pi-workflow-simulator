import type { JsonSchemaObject } from "../../shared/types.ts";

const GATE_OBJECT_KEYS = new Set(["command", "output", "schema", "timeoutMs"]);
export const GATE_INPUT_ERROR = "gate must be a non-empty command string or { command, output?: \"json\", schema?, timeoutMs? }.";

export interface GateObjectInput {
	command: string;
	output?: "json";
	schema?: JsonSchemaObject;
	timeoutMs?: number;
}

/** Validates the two accepted gate shapes without normalizing them. Shared by preflight and the workflow sandbox mirror. */
export function parseGateInput(gate: unknown): { ok: true; gate: GateObjectInput } | { ok: false; error: string } {
	if (typeof gate === "string") {
		return gate.trim() ? { ok: true, gate: { command: gate.trim() } } : { ok: false, error: GATE_INPUT_ERROR };
	}
	if (!gate || typeof gate !== "object" || Array.isArray(gate)) return { ok: false, error: GATE_INPUT_ERROR };
	const value = gate as Record<string, unknown>;
	for (const key of Object.keys(value)) {
		if (!GATE_OBJECT_KEYS.has(key)) return { ok: false, error: `gate.${key} is not supported.` };
	}
	if (typeof value.command !== "string" || !value.command.trim()) return { ok: false, error: GATE_INPUT_ERROR };
	if (value.output !== undefined && value.output !== "json") return { ok: false, error: "gate.output must be \"json\" when present." };
	if (value.schema !== undefined) {
		if (value.output !== "json") return { ok: false, error: "gate.schema requires gate.output: \"json\"." };
		if (!value.schema || typeof value.schema !== "object" || Array.isArray(value.schema)) return { ok: false, error: "gate.schema must be a JSON Schema object." };
	}
	if (value.timeoutMs !== undefined && (!Number.isInteger(value.timeoutMs) || (value.timeoutMs as number) < 1)) return { ok: false, error: "gate.timeoutMs must be an integer >= 1." };
	const parsed: GateObjectInput = { command: value.command.trim() };
	if (value.output === "json") parsed.output = "json";
	// SAFETY: schema was checked above to be a non-array object; timeoutMs to be an integer >= 1.
	if (value.schema !== undefined) parsed.schema = value.schema as JsonSchemaObject;
	if (value.timeoutMs !== undefined) parsed.timeoutMs = value.timeoutMs as number;
	return { ok: true, gate: parsed };
}
export function describeGateAcceptanceConflict(gate: unknown, acceptance: unknown): string {
	const render = (value: unknown): string => {
		let encoded: string;
		try {
			encoded = JSON.stringify(value) ?? String(value);
		} catch {
			encoded = String(value);
		}
		return encoded.length > 120 ? `${encoded.slice(0, 120)}...` : encoded;
	};
	return ` Both fields were present: gate=${render(gate)} acceptance=${render(acceptance)}.`;
}
