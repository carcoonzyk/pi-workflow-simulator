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

const GLOBAL_OBJECT_NAMES: ReadonlySet<string> = new Set(GLOBAL_OBJECTS);
const UNMODELLED_TIMER_NAMES: ReadonlySet<string> = new Set(UNMODELLED_TIMER_GLOBALS);

const COMPUTED_GLOBAL_REASON = "A dynamically named global cannot be resolved to a modelled capability, so the simulator refuses instead of guessing.";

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

/**
 * Folds a computed property expression back to a literal string when it is one.
 *
 * `globalThis["set" + "Timeout"]` and `limits["set" + "Timeout"]` spell a timer
 * name without ever writing it as a single identifier, so the census would miss
 * them. Only constant expressions fold; anything dynamic stays unresolved and is
 * left to the base-object rule below.
 */
function staticPropertyName(node: AstNode): string | undefined {
	if (node.type === "Literal" && typeof node.value === "string") return node.value;
	if (node.type === "TemplateLiteral" && Array.isArray(node.expressions) && node.expressions.length === 0) {
		const [element] = Array.isArray(node.quasis) ? node.quasis : [];
		if (!isAstNode(element) || typeof element.value !== "object" || element.value === null) return undefined;
		const cooked = (element.value as { cooked?: unknown }).cooked;
		return typeof cooked === "string" ? cooked : undefined;
	}
	if (node.type === "BinaryExpression" && node.operator === "+") {
		const left = isAstNode(node.left) ? staticPropertyName(node.left) : undefined;
		const right = isAstNode(node.right) ? staticPropertyName(node.right) : undefined;
		return left === undefined || right === undefined ? undefined : left + right;
	}
	return undefined;
}

/**
 * Extends the global-object name set with `const g = globalThis` style aliases.
 *
 * Why: the first review found that `const g = globalThis; g.setTimeout(...)` was
 * refused only because the *member name* was still written out. Once the name is
 * computed (`g["set" + "Timeout"]`) nothing but the base object is left, and an
 * alias defeated the base check as surely as renaming a local defeated a syntax
 * match. Aliases are tracked in program order, so a chained alias (`const h = g`)
 * resolves too.
 */
function recordGlobalAlias(target: unknown, source: unknown, aliases: Set<string>): void {
	if (!isAstNode(target) || target.type !== "Identifier" || typeof target.name !== "string") return;
	if (!isAstNode(source) || source.type !== "Identifier" || typeof source.name !== "string") return;
	if (aliases.has(source.name)) aliases.add(target.name);
}

/**
 * The identifier a destructuring pattern reads from: `globalThis` in
 * `const { [name]: timer } = globalThis`, or in `({ [name]: timer } = g)`.
 * A nested pattern has no statically known source object, so it resolves to
 * `undefined` rather than guessing.
 */
function destructuringSourceName(ancestors: Ancestors): string | undefined {
	const pattern = ancestors.at(-1);
	const holder = ancestors.at(-2);
	if (pattern === undefined || holder === undefined) return undefined;
	let source: unknown;
	if (holder.type === "VariableDeclarator" && holder.id === pattern) source = holder.init;
	else if (holder.type === "AssignmentExpression" && holder.left === pattern) source = holder.right;
	return isAstNode(source) && source.type === "Identifier" && typeof source.name === "string" ? source.name : undefined;
}

/**
 * Positions where the identifier *names* something instead of reading a value.
 *
 * The `Property` case needs the grandparent because one node type serves two
 * syntaxes, and the same position means opposite things in them:
 * - object *literal* `{ setTimeout: 30 }`: the key names a field. Definition.
 * - object *pattern* `{ setTimeout: st }`: the key reads that field off the
 *   source object, so `const { setTimeout: st } = globalThis` reads the timer.
 * - object *pattern* `{ delay: setTimeout }`: the value is the new binding.
 *
 * Filing a pattern key as a definition is a false green, not an
 * over-approximation: the read leaves the census and a caught timer call
 * completes silently (review round 3, P1).
 */
function isDefinitionName(node: AstNode, ancestors: Ancestors): boolean {
	const parent = ancestors.at(-1);
	if (parent === undefined) return false;
	switch (parent.type) {
		case "Property": {
			if (ancestors.at(-2)?.type === "ObjectPattern") return parent.value === node;
			// A shorthand literal property ({ setTimeout }) reads the name; a longhand
			// key ({ setTimeout: 30 }) only defines a field called setTimeout.
			return parent.computed !== true && parent.key === node && parent.shorthand !== true;
		}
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
 *
 * Four rules cover the ways a name can be hidden:
 * 1. an identifier in a read position is a read of that name - a destructuring
 *    key included, because it reads that field off the source object exactly like
 *    a member access does (`const { setTimeout: st } = globalThis`);
 * 2. a computed member whose property folds to a timer name is that same read - the
 *    name is spelled, only the identifier is gone (`["set" + "Timeout"]`);
 * 3. a computed member on the global object *or any alias of it* keeps the name
 *    dynamic, so the capability is refused as a dynamic global read;
 * 4. a computed *destructuring key* gets the last two treatments as well: it
 *    either folds to a timer name or stays dynamic on a global source object.
 *
 * Domain statement (restated after review round 3, which falsified an earlier
 * "the scan domain equals the production domain" claim):
 * - closed: identifier reads in every position acorn can produce (statements,
 *   calls, member names, destructuring keys, defaults), constant-folded computed
 *   names, dynamic computed members on a global object or an alias of one, and
 *   the destructuring twins of both;
 * - declared out of domain: a name assembled at runtime and handed to a reflective
 *   API (`Reflect.get(globalThis, "set" + "Timeout")`) or written only as text in
 *   a string. That is not a hidden clock: the kernel runs the script in
 *   `vm.createContext` over its own sandbox object, where every timer name is
 *   `"undefined"`, so the read yields `undefined` on the production sandbox too -
 *   refusing it would mean inventing a capability production does not have.
 *
 * Over-approximation, stated rather than hidden: `local.setTimeout(...)` and
 * `local["setTimeout"]` on a script-local object whose field happens to be named
 * after a timer are refused as well, because the base expression is never resolved
 * (rule 2 is base-independent by design: a visible UNSUPPORTED beats a missed
 * clock). A script that does not parse is left to the kernel's own syntax error -
 * this scan never turns a parse failure into a capability verdict.
 */
/**
 * Records a hit under the capability's own feature name, so the map key and the
 * ledger entry cannot drift into two spellings of the same capability.
 */
function recordHit(hits: Map<string, UnsupportedCapability>, capability: UnsupportedCapability): void {
	if (!hits.has(capability.feature)) hits.set(capability.feature, capability);
}

/** The capability a read of `name` proves (one place defines the feature spelling). */
function timerReadCapability(name: string): UnsupportedCapability {
	return unsupportedCapability(`timer.${name}`, "read", UNMODELLED_SURFACE_REASONS.timer);
}

/** The capability a dynamic computed name on `base` proves (rule 3 and rule 4). */
function dynamicGlobalCapability(base: string): UnsupportedCapability {
	return unsupportedCapability(`global.${base}`, "computed-member-access", COMPUTED_GLOBAL_REASON);
}

/**
 * Rules 2 and 3 on a computed member: a folded timer name is that same read, and a
 * dynamic name on a global object (or an alias of one) is a dynamic global read.
 * A literal global object keeps its own surface name, so a report reader sees
 * "globalThis" rather than a guess about what the computed name would be.
 */
function scanComputedMember(node: AstNode, globalAliases: ReadonlySet<string>, hits: Map<string, UnsupportedCapability>): void {
	if (node.type !== "MemberExpression" || node.computed !== true) return;
	if (!isAstNode(node.object) || node.object.type !== "Identifier" || typeof node.object.name !== "string") return;
	const base = node.object.name;
	if (GLOBAL_OBJECT_NAMES.has(base)) {
		recordHit(hits, dynamicGlobalCapability(base));
		return;
	}
	const property = isAstNode(node.property) ? staticPropertyName(node.property) : undefined;
	if (property !== undefined && UNMODELLED_TIMER_NAMES.has(property)) {
		recordHit(hits, timerReadCapability(property));
		return;
	}
	if (globalAliases.has(base)) recordHit(hits, dynamicGlobalCapability(base));
}

/**
 * Rule 4 on a destructuring key: the name is not written as an identifier at all,
 * so neither rule 1 nor the member rules can see it. A key that folds is a timer
 * read; a key that stays dynamic leaves the source object as the only evidence,
 * which refuses exactly like a computed member on a global object.
 */
function scanComputedPatternKey(node: AstNode, ancestors: Ancestors, globalAliases: ReadonlySet<string>, hits: Map<string, UnsupportedCapability>): void {
	if (node.type !== "Property" || node.computed !== true || ancestors.at(-1)?.type !== "ObjectPattern") return;
	const key = isAstNode(node.key) ? node.key : undefined;
	const name = key === undefined ? undefined : staticPropertyName(key);
	if (name !== undefined) {
		if (UNMODELLED_TIMER_NAMES.has(name)) recordHit(hits, timerReadCapability(name));
		return;
	}
	const base = destructuringSourceName(ancestors);
	if (base !== undefined && globalAliases.has(base)) recordHit(hits, dynamicGlobalCapability(base));
}

export function scanUnmodelledAsyncCapabilities(script: string): readonly UnsupportedCapability[] {
	let ast: unknown;
	try {
		ast = parse(`async function __simulatorCapabilityProbe() {\n${script}\n}`, { ecmaVersion: "latest", sourceType: "script" });
	} catch {
		return [];
	}
	const hits = new Map<string, UnsupportedCapability>();
	const globalAliases = new Set<string>(GLOBAL_OBJECTS);
	walk(ast, [], (node, ancestors) => {
		if (node.type === "VariableDeclarator") {
			recordGlobalAlias(node.id, node.init, globalAliases);
			return;
		}
		if (node.type === "AssignmentExpression") {
			recordGlobalAlias(node.left, node.right, globalAliases);
			return;
		}
		scanComputedMember(node, globalAliases, hits);
		scanComputedPatternKey(node, ancestors, globalAliases, hits);
		if (node.type !== "Identifier" || typeof node.name !== "string" || !UNMODELLED_TIMER_NAMES.has(node.name)) return;
		if (isDefinitionName(node, ancestors)) return;
		recordHit(hits, timerReadCapability(node.name));
	});
	return [...hits.values()];
}
