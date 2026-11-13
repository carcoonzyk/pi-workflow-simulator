import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { isBuiltin } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { loadVendorManifest, type VendorManifestEntry } from "../../src/vendor/manifest.ts";
import { vendorRepoRoot } from "./root.ts";
import { projectionProblems, renderProjection, type ProjectionDeclaration } from "./projection.ts";
import { availableUpstream } from "./upstream.ts";

/**
 * Upstream byte verification for the vendored tree.
 *
 * `src/vendor/manifest.ts` proves the *recorded* digests match the committed
 * bytes. This module proves something stronger and only possible while the
 * read-only upstream checkout is present: that those bytes really are the
 * upstream bytes, so "we copied it verbatim" is a measurement and not a claim.
 *
 * The single entry point `upstreamProvenanceProblems()` is used both by the
 * repository gate and by the bite-proof fixtures, so a gate that stopped
 * comparing bytes would also stop failing its own proof.
 *
 * Two declared regions are not pinned by the digest alone
 * (docs/vendor-manifest.md): the authored import header and the narrowed type
 * projection. Neither is trusted here. The projection is rebuilt from upstream plus the rule
 * (`renderProjection`) and compared member line by member line; the header must
 * be import/blank lines only, and every import must resolve to a registered
 * vendored file, a locked dependency or a listed builtin - never to an arbitrary
 * capability (pi-workflow-simulator#17, review B1).
 */
export { availableUpstream, BASELINE_COMMIT, DEFAULT_UPSTREAM, readUpstreamCommit, UPSTREAM_ENV } from "./upstream.ts";
export type { ProjectionDeclaration } from "./projection.ts";

/**
 * Canonical grammar of `transformedRegion`. It is a DSL, not prose: the gate
 * parses it and reconstructs the vendored bytes from upstream, so an entry that
 * describes a transformation the gate cannot apply is a failure, not a comment.
 *
 * One upstream file may project several of its own declarations
 * (`;projection Name@from-to keep=m1,m2` repeated). The member list is part of
 * the rule because a narrowed interface is not derivable from upstream alone:
 * which members survive is an authored decision, which members they *are* is an
 * upstream fact. Keeping both in the manifest is what removes the old
 * self-reference, where the expected projection was read from the committed file.
 */
export type TransformedRegion =
	| { readonly kind: "authored" }
	| { readonly kind: "verbatim" }
	| {
			readonly kind: "extract";
			/** Lines at the top of the vendored file added by us (import header). */
			readonly headerLines: number;
			/** Inclusive 1-based upstream line ranges, concatenated in order. */
			readonly ranges: readonly (readonly [number, number])[];
			/** Type-only declarations appended after the slices, one span each. */
			readonly projections: readonly ProjectionDeclaration[];
	  };

const EXTRACT_HEAD = /^extract (?:header=(\d+) )?lines=((?:\d+-\d+)(?:,\d+-\d+)*)((?:;projection \S+ \S+)+)?$/u;
const PROJECTION_CLAUSE = /^projection ([A-Za-z_$][A-Za-z0-9_$]*)@(\d+)-(\d+) keep=([A-Za-z_$][A-Za-z0-9_$]*(?:,[A-Za-z_$][A-Za-z0-9_$]*)*)$/u;
const GRAMMAR = "extract [header=N] lines=a-b[,c-d];projection Name@from-to keep=m1,m2";

export function parseTransformedRegion(region: string): TransformedRegion {
	// An authored shell has no upstream body to describe; the token is the
	// declaration, and the file's own doc comment carries the reason.
	if (region === "authored") return { kind: "authored" };
	if (region === "verbatim") return { kind: "verbatim" };
	const match = EXTRACT_HEAD.exec(region);
	if (!match) throw new Error(`transformedRegion is not in the canonical grammar (${GRAMMAR}): ${JSON.stringify(region)}`);
	const [, header, ranges, clauses] = match;
	const parsedRanges = (ranges ?? "").split(",").map((range) => {
		const [from, to] = range.split("-").map(Number);
		if (from === undefined || to === undefined || !Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from) {
			throw new Error(`transformedRegion has an invalid line range: ${range}`);
		}
		return [from, to] as const;
	});
	const projections = clauses === undefined ? [] : clauses.slice(1).split(";").map((clause) => parseProjectionClause(clause, region));
	return { kind: "extract", headerLines: header === undefined ? 0 : Number(header), ranges: parsedRanges, projections };
}

function parseProjectionClause(clause: string, region: string): ProjectionDeclaration {
	const match = PROJECTION_CLAUSE.exec(clause);
	if (!match) {
		throw new Error(`transformedRegion has a projection clause outside the canonical grammar (projection Name@from-to keep=m1,m2): ${JSON.stringify(clause)} in ${JSON.stringify(region)}`);
	}
	const [, name, from, to, members] = match;
	const parsedFrom = Number(from);
	const parsedTo = Number(to);
	if (name === undefined || !Number.isInteger(parsedFrom) || !Number.isInteger(parsedTo) || parsedFrom < 1 || parsedTo < parsedFrom) {
		throw new Error(`transformedRegion has an invalid projection span: ${clause}`);
	}
	return { name, from: parsedFrom, to: parsedTo, members: (members ?? "").split(",") };
}

function lines(bytes: string): string[] {
	return bytes.split("\n");
}

/**
 * The declared import header, sliced out of the committed file.
 *
 * This is the only committed input `expectedVendoredBytes` accepts: the header is
 * the one authored region, and it is validated line by line (`headerProblems`)
 * before it is allowed to contribute bytes. The projection is NEVER taken from
 * here - it is derived from upstream (`renderProjection`).
 */
export function declaredHeader(rule: TransformedRegion, vendoredBytes: string): string[] {
	if (rule.kind !== "extract" || rule.headerLines === 0) return [];
	return lines(vendoredBytes).slice(0, rule.headerLines);
}

/** Rebuilds the vendored bytes from upstream, using only the declared rule and the validated header. */
export function expectedVendoredBytes(upstreamBytes: string, rule: TransformedRegion, header: readonly string[]): string {
	switch (rule.kind) {
		case "authored":
			throw new Error("an authored entry has no upstream-derived bytes");
		case "verbatim":
			return upstreamBytes;
		case "extract": {
			const body = rule.ranges.map(([from, to]) => `${lines(upstreamBytes).slice(from - 1, to).join("\n")}\n`).join("");
			const headerText = rule.headerLines === 0 || header.length === 0 ? "" : `${header.join("\n")}\n`;
			const projection = rule.projections.length === 0 ? "" : renderProjection(upstreamBytes, rule.projections);
			return headerText + body + projection;
		}
	}
}

/**
 * A declared import header may hold imports and blank lines and nothing else.
 *
 * Why this is a separate check: the header is copied from the *committed* file
 * itself (it is the one region allowed to differ from upstream), so neither the
 * digest nor the slice reconstruction constrains what it contains. Without this
 * rule a lane could park arbitrary capability bytes in the header and the
 * provenance gate would still be green.
 *
 * The rule stops at the import's terminating semicolon on purpose: matching
 * `^import\b.*` accepted `import { X } from "./types.ts"; const injected = 1;`
 * as a single "import line", which is the same injection one statement later
 * (review W-4). A multi-statement line is never a valid import header.
 */
const HEADER_LINE = /^(?:import\b[^;]*;?|)$/u;
const IMPORT_FROM = /\bfrom\s*["']([^"']+)["']/u;
const IMPORT_SIDE_EFFECT = /^import\s*["']([^"']+)["']/u;

/**
 * Packages a declared header may import. They must equal package.json's runtime
 * dependencies (test/vendor/projection-guard.test.ts pins the equality): runtime
 * third-party code is not vendored, so an unlocked package name in a header would
 * be an unrecorded dependency.
 */
export const LOCKED_DEPENDENCIES: readonly string[] = ["acorn", "ajv", "jsonc-parser"];

/**
 * The closed set of Node builtins a declared header may name, spelled verbatim.
 *
 * The first version of this guard accepted every builtin Node resolves, which is
 * not a permission but a fact about Node: `node:child_process` resolves too, and
 * the header is the one authored region no other guard reaches (review B1). A
 * builtin is therefore allowed only when it is listed here **and** some committed
 * header really uses it - `test/vendor/header-capability.test.ts` pins the list to
 * the header census in both directions, so widening it is a reviewed manifest
 * change rather than a quiet pass.
 */
export const HEADER_BUILTINS: readonly string[] = ["node:path"];

/**
 * Node builtins that hand authored bytes a host capability: process execution,
 * the network, runtime module loading and runtime code compilation.
 *
 * The whitelist above already refuses them; naming them buys a failure message
 * that says *why* instead of "not on the whitelist", and it is what the bite
 * proofs assert against (review B1).
 */
export const CAPABILITY_BUILTINS: readonly string[] = [
	"node:child_process",
	"node:cluster",
	"node:dgram",
	"node:fs",
	"node:fs/promises",
	"node:http",
	"node:http2",
	"node:https",
	"node:module",
	"node:net",
	"node:process",
	"node:tls",
	"node:vm",
	"node:worker_threads",
];

export interface HeaderRegistry {
	/** Repository root the relative import is resolved against. */
	readonly root: string;
	/** Every `vendoredPath` the manifest registers with role `vendored`. */
	readonly registered: ReadonlySet<string>;
}

/** The module specifier one header line names, or `undefined` when it names none. */
function headerLineSpecifier(line: string): string | undefined {
	return IMPORT_FROM.exec(line)?.[1] ?? IMPORT_SIDE_EFFECT.exec(line)?.[1];
}

/**
 * Every specifier the declared header names, in file order.
 *
 * Exported so the capability census (`test/vendor/header-capability.test.ts`) reads
 * the header through the same extractor as the gate instead of restating it.
 */
export function headerSpecifiers(rule: TransformedRegion, vendoredBytes: string): string[] {
	const specifiers: string[] = [];
	for (const line of declaredHeader(rule, vendoredBytes)) {
		const specifier = headerLineSpecifier(line);
		if (specifier !== undefined) specifiers.push(specifier);
	}
	return specifiers;
}

/** Problems with the declared import header; empty when there is no header. */
export function headerProblems(rule: TransformedRegion, vendoredBytes: string, vendoredPath: string, registry: HeaderRegistry): string[] {
	if (rule.kind !== "extract" || rule.headerLines === 0) return [];
	const problems: string[] = [];
	declaredHeader(rule, vendoredBytes).forEach((line, index) => {
		const where = `${vendoredPath}: header line ${index + 1}`;
		if (!HEADER_LINE.test(line)) {
			problems.push(`${where} is neither an import nor blank: ${JSON.stringify(line)}`);
			return;
		}
		if (line.trim() === "") return;
		const specifier = headerLineSpecifier(line);
		if (specifier === undefined) {
			problems.push(`${where} names no module specifier: ${JSON.stringify(line)}`);
			return;
		}
		problems.push(...specifierProblems(specifier, vendoredPath, where, registry));
	});
	return problems;
}

/**
 * An import in an authored header must land on bytes this repository has recorded:
 * a manifest-registered vendored file, a locked dependency, or a builtin from the
 * closed `HEADER_BUILTINS` whitelist. A specifier that points at anything else
 * fails here instead of being caught later by module resolution or typecheck
 * (pi-workflow-simulator#17 item 3).
 *
 * "Node resolves it" is deliberately not a case: that predicate is true for
 * `node:child_process` and `node:net` as well, so trusting it hands the author of
 * the header the entire host (review B1).
 */
function specifierProblems(specifier: string, vendoredPath: string, where: string, registry: HeaderRegistry): string[] {
	if (specifier.startsWith("node:")) {
		if (CAPABILITY_BUILTINS.includes(specifier)) {
			return [`${where} imports ${specifier}, a host capability that no declared header may reach`];
		}
		if (HEADER_BUILTINS.includes(specifier)) return [];
		return [`${where} imports ${specifier}, which is not on the closed builtin whitelist (${HEADER_BUILTINS.join(", ")})`];
	}
	// Node also resolves the unprefixed builtin names. Accepting them would let the
	// whitelist be sidestepped by spelling the same module two ways (review P2-1).
	if (isBuiltin(specifier)) {
		return [`${where} imports the bare builtin ${JSON.stringify(specifier)}; a builtin must be spelled "node:<name>" and be on the closed whitelist (${HEADER_BUILTINS.join(", ")})`];
	}
	if (specifier.startsWith("./") || specifier.startsWith("../")) {
		const target = relative(registry.root, resolve(dirname(join(registry.root, vendoredPath)), specifier)).split("\\").join("/");
		if (registry.registered.has(target)) return [];
		return [`${where} imports ${specifier}, which resolves to ${target} - not a manifest-registered vendored file`];
	}
	if (LOCKED_DEPENDENCIES.includes(specifier)) return [];
	return [`${where} imports ${specifier}, which is neither a registered vendored file nor a locked dependency (${LOCKED_DEPENDENCIES.join(", ")})`];
}

function sha256(bytes: string): string {
	return createHash("sha256").update(bytes).digest("hex");
}

export interface ProvenanceOptions {
	readonly root?: string;
	/**
	 * `undefined` means "upstream absent": only manifest anchors are verified. The
	 * `| undefined` is explicit so the option also accepts a computed
	 * `string | undefined` under `exactOptionalPropertyTypes` - passing it must stay
	 * allowed, because "absent" is a real value here and not a missing argument.
	 */
	readonly upstreamRoot?: string | undefined;
}

/**
 * Every problem found, as `"<vendoredPath>: <detail>"`. An empty array means the
 * vendored bytes equal the upstream bytes under the declared transformation.
 */
export function upstreamProvenanceProblems(options: ProvenanceOptions = {}): string[] {
	const root = options.root ?? vendorRepoRoot();
	const upstreamRoot = options.upstreamRoot === undefined ? availableUpstream(root) : options.upstreamRoot;
	const entries = loadVendorManifest(root);
	const registry: HeaderRegistry = {
		root,
		registered: new Set(entries.filter((entry) => entry.role === "vendored").map((entry) => entry.vendoredPath)),
	};
	const problems: string[] = [];
	for (const entry of entries) {
		problems.push(...entryProblems({ root, upstreamRoot, registry }, entry));
	}
	return problems;
}

interface ProvenanceContext {
	readonly root: string;
	readonly upstreamRoot: string | undefined;
	readonly registry: HeaderRegistry;
}

function entryProblems(context: ProvenanceContext, entry: VendorManifestEntry): string[] {
	const problems: string[] = [];
	const vendoredPath = join(context.root, entry.vendoredPath);
	if (!existsSync(vendoredPath)) {
		problems.push(`${entry.vendoredPath}: vendored file is missing`);
		return problems;
	}
	let rule: TransformedRegion;
	try {
		rule = parseTransformedRegion(entry.transformedRegion);
	} catch (error) {
		problems.push(`${entry.vendoredPath}: ${error instanceof Error ? error.message : String(error)}`);
		return problems;
	}
	const vendoredBytes = readFileSync(vendoredPath, "utf8");
	if (sha256(vendoredBytes) !== entry.vendoredSha256) {
		problems.push(`${entry.vendoredPath}: committed bytes do not match the recorded vendoredSha256`);
	}
	if (entry.role === "authored") {
		if (rule.kind !== "authored") problems.push(`${entry.vendoredPath}: an authored entry must declare transformedRegion "authored"`);
		if (entry.upstreamPath !== undefined || entry.upstreamSha256 !== undefined) problems.push(`${entry.vendoredPath}: authored entry claims upstream bytes`);
		return problems;
	}
	if (rule.kind === "authored") problems.push(`${entry.vendoredPath}: a vendored entry cannot declare transformedRegion "authored"`);
	if (entry.upstreamPath === undefined || entry.upstreamSha256 === undefined) {
		problems.push(`${entry.vendoredPath}: vendored entry is missing its upstream anchor`);
		return problems;
	}
	// The header check needs only the manifest registry, so it runs even when the
	// checkout is absent: an import target that is not recorded must never ride a
	// missing upstream (pi-workflow-simulator#17 item 3).
	problems.push(...headerProblems(rule, vendoredBytes, entry.vendoredPath, context.registry));
	if (context.upstreamRoot === undefined) return problems;
	const upstreamPath = join(context.upstreamRoot, entry.upstreamPath);
	if (!existsSync(upstreamPath)) {
		problems.push(`${entry.vendoredPath}: upstream file ${entry.upstreamPath} is missing from the checkout`);
		return problems;
	}
	const upstreamBytes = readFileSync(upstreamPath, "utf8");
	if (sha256(upstreamBytes) !== entry.upstreamSha256) {
		problems.push(`${entry.vendoredPath}: upstream bytes of ${entry.upstreamPath} do not match the recorded upstreamSha256`);
		return problems;
	}
	const declared = rule.kind === "extract" ? rule.projections : [];
	const projectionIssues = projectionProblems(upstreamBytes, declared, vendoredBytes, entry.vendoredPath);
	problems.push(...projectionIssues);
	if (projectionIssues.length === 0) {
		let expected: string | undefined;
		try {
			expected = expectedVendoredBytes(upstreamBytes, rule, declaredHeader(rule, vendoredBytes));
		} catch (error) {
			problems.push(`${entry.vendoredPath}: ${error instanceof Error ? error.message : String(error)}`);
		}
		if (expected !== undefined && expected !== vendoredBytes) {
			problems.push(`${entry.vendoredPath}: vendored bytes are not the declared transformation of ${entry.upstreamPath} (transformedRegion: ${entry.transformedRegion})`);
		}
	}
	return problems;
}
