import { parse } from "acorn";
import type { UnsupportedCapability } from "../contracts/verdict.ts";

/**
 * Why this module exists.
 *
 * The vendored kernel refuses an option it was not given, but a plain
 * rejection is invisible once the workflow script catches it: a script that
 * wraps `runs.host(...)` in `try/catch` would finish "successfully" and the run
 * would look like an ordinary completion. Design #4 section 1 forbids that: an
 * unmodelled capability must stay UNSUPPORTED even when the script swallows the
 * error, and it must never be classified by matching error text (#4 section 4).
 *
 * So the simulator keeps a sticky ledger: the refusal stubs mark the capability
 * first, then refuse. The kernel reads the ledger after the run and upgrades the
 * outcome, no matter what the script did with the error.
 */
export class UnsupportedCapabilityError extends Error {
	readonly capability: UnsupportedCapability;

	constructor(capability: UnsupportedCapability) {
		super(`Unsupported capability: ${capability.feature} (${capability.operation}). ${capability.reason}`);
		this.name = "UnsupportedCapabilityError";
		this.capability = capability;
	}
}

/** Sticky, de-duplicated record of every unmodelled capability the script touched. */
export class CapabilityLedger {
	private readonly entries: UnsupportedCapability[] = [];

	/** Records a touch; repeated touches of the same surface collapse to one entry. */
	record(capability: UnsupportedCapability): void {
		if (this.entries.some((entry) => entry.feature === capability.feature && entry.operation === capability.operation)) return;
		this.entries.push(capability);
	}

	/** Records the touch and returns the error a refusal stub must reject with. */
	refuse(capability: UnsupportedCapability): UnsupportedCapabilityError {
		this.record(capability);
		return new UnsupportedCapabilityError(capability);
	}

	capabilities(): readonly UnsupportedCapability[] {
		return this.entries.map((entry) => ({ ...entry }));
	}

	get touched(): boolean {
		return this.entries.length > 0;
	}
}

/** Runtime surfaces the first release does not model (design #4 section 1). */
export function unsupportedCapability(feature: string, operation: string, reason: string): UnsupportedCapability {
	return { feature, operation, reason };
}

/**
 * Globals that would introduce an asynchronous clock the simulator does not
 * drive. The kernel's worker sandbox exposes none of them, so the only way a
 * script could reach one is either a `ReferenceError` it may catch or a
 * dynamically built name; both must fail closed here instead.
 */
export const UNMODELLED_TIMER_GLOBALS: readonly string[] = [
	"setTimeout",
	"clearTimeout",
	"setInterval",
	"clearInterval",
	"setImmediate",
	"clearImmediate",
	"queueMicrotask",
];

/** Objects whose computed member access can build an unmodelled global name. */
const GLOBAL_OBJECTS: readonly string[] = ["globalThis", "global", "window", "self"];

interface AstNode {
	type: string;
	[name: string]: unknown;
}

function isAstNode(value: unknown): value is AstNode {
	return typeof value === "object" && value !== null && !Array.isArray(value) && typeof (value as { type?: unknown }).type === "string";
}

function walk(node: unknown, parent: AstNode | undefined, visit: (node: AstNode, parent: AstNode | undefined) => void): void {
	if (Array.isArray(node)) {
		for (const child of node) walk(child, parent, visit);
		return;
	}
	if (!isAstNode(node)) return;
	visit(node, parent);
	// Only nodes carry a string `type`; scalars, `loc`/`range` and `regex` objects are
	// ignored by isAstNode, so no key may be skipped blindly — doing that once hid
	// every child of an ExpressionStatement (`await new Promise(...)` included).
	for (const value of Object.values(node)) walk(value, node, visit);
}

function isPropertyKey(node: AstNode, parent: AstNode | undefined): boolean {
	if (!parent || parent.type !== "Property" || parent.computed === true) return false;
	return parent.key === node;
}

function isMemberProperty(node: AstNode, parent: AstNode | undefined): boolean {
	if (!parent || parent.type !== "MemberExpression" || parent.computed === true) return false;
	return parent.property === node;
}

function isDeclarationName(node: AstNode, parent: AstNode | undefined): boolean {
	if (!parent) return false;
	if (parent.type === "VariableDeclarator") return parent.id === node;
	if (parent.type === "FunctionDeclaration" || parent.type === "FunctionExpression" || parent.type === "ArrowFunctionExpression") return parent.id === node;
	return false;
}

/**
 * Conservative static scan for asynchronous capabilities the simulator cannot
 * drive. It only ever produces refusals: a false positive downgrades a run to
 * UNSUPPORTED (visible, never a silent pass), while a missed dynamic name would
 * be a false green, which is why computed access on a global object is refused
 * outright. A script that does not parse is left to the kernel's own syntax
 * error — this scan never turns a parse failure into a capability verdict.
 */
export function scanUnmodelledAsyncCapabilities(script: string): readonly UnsupportedCapability[] {
	let ast: unknown;
	try {
		ast = parse(`async function __simulatorCapabilityProbe() {\n${script}\n}`, { ecmaVersion: "latest", sourceType: "script" });
	} catch {
		return [];
	}
	const hits = new Map<string, UnsupportedCapability>();
	walk(ast, undefined, (node, parent) => {
		if (node.type === "Identifier" && typeof node.name === "string" && UNMODELLED_TIMER_GLOBALS.includes(node.name) && !isPropertyKey(node, parent) && !isMemberProperty(node, parent) && !isDeclarationName(node, parent)) {
			hits.set(node.name, unsupportedCapability(`timer.${node.name}`, "call", "The simulator drives completion, timeout and stop from scenario events; a script-owned timer would let a workflow finish on a clock the scenario cannot observe."));
			return;
		}
		if (node.type === "MemberExpression" && node.computed === true && isAstNode(node.object) && node.object.type === "Identifier" && typeof node.object.name === "string" && GLOBAL_OBJECTS.includes(node.object.name)) {
			const surface = `global.${node.object.name}`;
			hits.set(surface, unsupportedCapability(surface, "computed-member-access", "A dynamically named global cannot be resolved to a modelled capability, so the simulator refuses instead of guessing."));
		}
	});
	return [...hits.values()];
}
