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
 * So the simulator keeps a sticky ledger: a refusal stub marks the capability
 * first, then refuses - or, for the surfaces the kernel traces itself, the
 * kernel's own `operation: "started"` entry marks it. The kernel reads the
 * ledger after the run and upgrades the outcome, no matter what the script did
 * with the error.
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

/** Why each host-side surface is refused; one text per surface, shared by every caller. */
export const UNMODELLED_SURFACE_REASONS = {
	host: "The simulator never runs host commands: a host step is external infrastructure the scenario cannot observe or control.",
	status: "Child status lookups need a real run registry; the simulator has no such registry and will not guess a child state.",
	steer: "Steering delivers a message into a running child; the simulator has no live child to deliver into.",
	state: "Mission state is durable cross-run storage; the simulator models a single run and has no mission ledger.",
	resume: "A keyed workflow receipt is looked up in the real run store. The simulator passes retained run ids through verbatim and cannot resolve a receipt.",
	lanes: "`runs.lanes` expands into a lane topology the first release does not model; its child launches stay visible as ordinary calls.",
	timer: "The simulator drives completion, timeout and stop from scenario events; a script-owned timer would let a workflow finish on a clock the scenario cannot observe.",
} as const;

/**
 * Kernel trace operations that mean "the script reached a host-side surface".
 *
 * The kernel records these itself (it pushes `state: "started"` *before* it
 * validates, steers or asks the host), which is why the touch is read from the
 * trace instead of from the refusal stub. `runs.steer` before a launch never
 * reaches the stub at all - the kernel refuses it first - so a stub-only ledger
 * silently completed that case (review W-1).
 */
const TRACE_HOST_SURFACES: Readonly<Record<string, { readonly feature: string; readonly operation: (key: string) => string; readonly reason: string }>> = {
	host: { feature: "runs.host", operation: (key) => `runs.host('${key}')`, reason: UNMODELLED_SURFACE_REASONS.host },
	steer: { feature: "runs.steer", operation: (key) => `runs.steer('${key}')`, reason: UNMODELLED_SURFACE_REASONS.steer },
	status: { feature: "runs.status", operation: (key) => `runs.status('${key}')`, reason: UNMODELLED_SURFACE_REASONS.status },
};

/** The capability a traced host-side attempt proves, or `undefined` for other operations. */
export function tracedHostSurfaceCapability(operation: string, key: string): UnsupportedCapability | undefined {
	const surface = TRACE_HOST_SURFACES[operation];
	return surface === undefined ? undefined : unsupportedCapability(surface.feature, surface.operation(key), surface.reason);
}

/**
 * Globals that would introduce an asynchronous clock the simulator does not
 * drive. The kernel's worker sandbox exposes none of them, so a script can only
 * reach a timer by *reading* one of these names.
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

type Ancestors = readonly AstNode[];

function walk(node: unknown, ancestors: Ancestors, visit: (node: AstNode, ancestors: Ancestors) => void): void {
	if (Array.isArray(node)) {
		for (const child of node) walk(child, ancestors, visit);
		return;
	}
	if (!isAstNode(node)) return;
	visit(node, ancestors);
	// Only nodes carry a string `type`; scalars, `loc`/`range` and `regex` objects are
	// ignored by isAstNode, so no key may be skipped blindly - doing that once hid
	// every child of an ExpressionStatement (`await new Promise(...)` included).
	const next = [...ancestors, node];
	for (const value of Object.values(node)) walk(value, next, visit);
}

/** Positions where the identifier *names* something instead of reading a value. */
function isDefinitionName(node: AstNode, parent: AstNode): boolean {
	switch (parent.type) {
		case "Property":
			// A shorthand property ({ setTimeout }) reads the name; a longhand key
			// ({ setTimeout: 30 }) only defines a field called setTimeout.
			return parent.computed !== true && parent.key === node && parent.shorthand !== true;
		case "MethodDefinition":
		case "PropertyDefinition":
			return parent.computed !== true && parent.key === node;
		case "VariableDeclarator":
			return parent.id === node;
		case "FunctionDeclaration":
		case "FunctionExpression":
		case "ArrowFunctionExpression":
			return parent.id === node || (Array.isArray(parent.params) && parent.params.includes(node));
		case "ClassDeclaration":
		case "ClassExpression":
			return parent.id === node;
		case "LabeledStatement":
		case "BreakStatement":
		case "ContinueStatement":
			return parent.label === node;
		case "ImportSpecifier":
		case "ImportDefaultSpecifier":
		case "ImportNamespaceSpecifier":
			return true;
		default:
			return false;
	}
}

/**
 * Conservative static scan for asynchronous capabilities the simulator cannot
 * drive. It only ever produces refusals: a false positive downgrades a run to
 * UNSUPPORTED (visible, never a silent pass), while a missed read would be a
 * false green on an unobserved clock.
 *
 * The scan domain is "every read of a timer name", not "a call that looks like a
 * global call". This is deliberate: a syntax tree cannot tell `globalThis`,
 * `const g = globalThis` and some local object apart, and the sandbox contains no
 * timer object at all, so the only way to obtain one is to read one of the names.
 * Reading it through a computed member (`globalThis["set" + "Timeout"]`) hides the
 * name from the census, so any computed access on a global object is refused too.
 *
 * Over-approximation, stated rather than hidden: `local.setTimeout(...)` on a
 * script-local object whose field happens to be named after a timer is refused as
 * well, because the base expression is not resolved. A script that does not parse
 * is left to the kernel's own syntax error - this scan never turns a parse failure
 * into a capability verdict.
 */
export function scanUnmodelledAsyncCapabilities(script: string): readonly UnsupportedCapability[] {
	let ast: unknown;
	try {
		ast = parse(`async function __simulatorCapabilityProbe() {\n${script}\n}`, { ecmaVersion: "latest", sourceType: "script" });
	} catch {
		return [];
	}
	const hits = new Map<string, UnsupportedCapability>();
	walk(ast, [], (node, ancestors) => {
		if (node.type === "MemberExpression" && node.computed === true && isAstNode(node.object) && node.object.type === "Identifier" && typeof node.object.name === "string" && GLOBAL_OBJECTS.includes(node.object.name)) {
			const surface = `global.${node.object.name}`;
			hits.set(surface, unsupportedCapability(surface, "computed-member-access", "A dynamically named global cannot be resolved to a modelled capability, so the simulator refuses instead of guessing."));
			return;
		}
		if (node.type !== "Identifier" || typeof node.name !== "string" || !UNMODELLED_TIMER_GLOBALS.includes(node.name)) return;
		const parent = ancestors.at(-1);
		if (parent !== undefined && isDefinitionName(node, parent)) return;
		hits.set(node.name, unsupportedCapability(`timer.${node.name}`, "read", UNMODELLED_SURFACE_REASONS.timer));
	});
	return [...hits.values()];
}
