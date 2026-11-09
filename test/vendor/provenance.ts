import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { loadVendorManifest, vendorRoot, type VendorManifestEntry } from "../../src/vendor/manifest.ts";

/**
 * Upstream byte verification for the vendored tree.
 *
 * `src/vendor/manifest.ts` proves the *recorded* digests match the committed
 * bytes. This module proves something stronger and only possible while the
 * read-only upstream checkout is present: that those bytes really are the
 * upstream bytes, so "we copied it verbatim" is a measurement and not a claim.
 *
 * The single entry point `upstreamProvenanceProblems()` is used both by the
 * repository gate and by the bite-proof fixture, so a gate that stopped
 * comparing bytes would also stop failing its own proof.
 */
export const BASELINE_COMMIT = "d85cc77024c745df19a84ed5b676ae2327331091";
export const UPSTREAM_ENV = "PI_SUBAGENTS_UPSTREAM";
export const DEFAULT_UPSTREAM = "/absolute/project/Workspace/gitea/github/AI/AGENT/PI/PLUIN/参考/pi-subagents";

/**
 * Canonical grammar of `transformedRegion`. It is a DSL, not prose: the gate
 * parses it and reconstructs the vendored bytes from upstream, so an entry that
 * describes a transformation the gate cannot apply is a failure, not a comment.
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
			/** Optional type-only projection appended after the slices. */
			readonly projection?: { readonly name: string; readonly from: number; readonly to: number };
	  };

const EXTRACT_PATTERN = /^extract (?:header=(\d+) )?lines=((?:\d+-\d+)(?:,\d+-\d+)*)(?:;projection ([A-Za-z][A-Za-z0-9]*)@(\d+)-(\d+))?$/u;

export function parseTransformedRegion(region: string): TransformedRegion {
	// An authored shell has no upstream body to describe; the token is the
	// declaration, and the file's own doc comment carries the reason.
	if (region === "authored") return { kind: "authored" };
	if (region === "verbatim") return { kind: "verbatim" };
	const match = EXTRACT_PATTERN.exec(region);
	if (!match) throw new Error(`transformedRegion is not in the canonical grammar: ${JSON.stringify(region)}`);
	const [, header, ranges, projectionName, projectionFrom, projectionTo] = match;
	const parsedRanges = (ranges ?? "").split(",").map((range) => {
		const [from, to] = range.split("-").map(Number);
		if (from === undefined || to === undefined || !Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from) {
			throw new Error(`transformedRegion has an invalid line range: ${range}`);
		}
		return [from, to] as const;
	});
	const base = { kind: "extract" as const, headerLines: header === undefined ? 0 : Number(header), ranges: parsedRanges };
	if (projectionName === undefined) return base;
	return { ...base, projection: { name: projectionName, from: Number(projectionFrom), to: Number(projectionTo) } };
}

/** Commit of the read-only upstream checkout, read without spawning git. */
export function readUpstreamCommit(upstreamRoot: string): string | undefined {
	const gitDir = join(upstreamRoot, ".git");
	if (!existsSync(join(gitDir, "HEAD"))) return undefined;
	const head = readFileSync(join(gitDir, "HEAD"), "utf8").trim();
	if (!head.startsWith("ref: ")) return head;
	const ref = head.slice("ref: ".length).trim();
	const loose = join(gitDir, ref);
	if (existsSync(loose)) return readFileSync(loose, "utf8").trim();
	const packed = join(gitDir, "packed-refs");
	if (!existsSync(packed)) return undefined;
	for (const line of readFileSync(packed, "utf8").split("\n")) {
		const [sha, name] = line.trim().split(" ");
		if (name === ref && sha) return sha;
	}
	return undefined;
}

/** `undefined` when the checkout is absent: callers then fall back to manifest anchors. */
export function availableUpstream(root: string): string | undefined {
	const candidate = process.env[UPSTREAM_ENV] ?? DEFAULT_UPSTREAM;
	if (!existsSync(join(candidate, "src/workflows/scripted-workflow.ts"))) return undefined;
	const commit = readUpstreamCommit(candidate);
	return commit === BASELINE_COMMIT ? candidate : undefined;
}

const PROJECTION_MARKER = "// --- type projection: ";

function lines(bytes: string): string[] {
	return bytes.split("\n");
}

/** Rebuilds the vendored bytes from upstream, using only the declared rule. */
export function expectedVendoredBytes(upstreamBytes: string, rule: TransformedRegion, vendoredBytes: string): string {
	if (rule.kind === "authored") return vendoredBytes;
	if (rule.kind === "verbatim") return upstreamBytes;
	const body = rule.ranges.map(([from, to]) => `${lines(upstreamBytes).slice(from - 1, to).join("\n")}\n`).join("");
	const header = rule.headerLines === 0 ? "" : `${lines(vendoredBytes).slice(0, rule.headerLines).join("\n")}\n`;
	const projection = rule.projection === undefined ? "" : projectSection(vendoredBytes);
	return header + body + projection;
}

/**
 * A declared import header may hold imports and blank lines and nothing else.
 *
 * Why this is a separate check: the header is copied from the *vendored* file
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

/** Problems with the declared import header; empty when there is no header. */
export function headerProblems(rule: TransformedRegion, vendoredBytes: string, vendoredPath: string): string[] {
	if (rule.kind !== "extract" || rule.headerLines === 0) return [];
	const problems: string[] = [];
	lines(vendoredBytes)
		.slice(0, rule.headerLines)
		.forEach((line, index) => {
			if (!HEADER_LINE.test(line)) problems.push(`${vendoredPath}: header line ${index + 1} is neither an import nor blank: ${JSON.stringify(line)}`);
		});
	return problems;
}

/** The declared type projection block, from its marker to the end of the file. */
export function projectSection(vendoredBytes: string): string {
	const index = vendoredBytes.indexOf(PROJECTION_MARKER);
	if (index < 0) return "";
	return vendoredBytes.slice(index);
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
	const root = options.root ?? vendorRoot();
	const upstreamRoot = options.upstreamRoot === undefined ? availableUpstream(root) : options.upstreamRoot;
	const entries = loadVendorManifest(root);
	const problems: string[] = [];
	for (const entry of entries) {
		problems.push(...entryProblems(root, upstreamRoot, entry));
	}
	return problems;
}

function entryProblems(root: string, upstreamRoot: string | undefined, entry: VendorManifestEntry): string[] {
	const problems: string[] = [];
	const vendoredPath = join(root, entry.vendoredPath);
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
	if (upstreamRoot === undefined) return problems;
	const upstreamPath = join(upstreamRoot, entry.upstreamPath);
	if (!existsSync(upstreamPath)) {
		problems.push(`${entry.vendoredPath}: upstream file ${entry.upstreamPath} is missing from the checkout`);
		return problems;
	}
	const upstreamBytes = readFileSync(upstreamPath, "utf8");
	if (sha256(upstreamBytes) !== entry.upstreamSha256) {
		problems.push(`${entry.vendoredPath}: upstream bytes of ${entry.upstreamPath} do not match the recorded upstreamSha256`);
		return problems;
	}
	const expected = expectedVendoredBytes(upstreamBytes, rule, vendoredBytes);
	if (expected !== vendoredBytes) {
		problems.push(`${entry.vendoredPath}: vendored bytes are not the declared transformation of ${entry.upstreamPath} (transformedRegion: ${entry.transformedRegion})`);
	}
	problems.push(...headerProblems(rule, vendoredBytes, entry.vendoredPath));
	if (rule.kind === "extract" && rule.projection !== undefined) problems.push(...projectionProblems(upstreamBytes, rule.projection, vendoredBytes, entry.vendoredPath));
	return problems;
}

/** Every declared projection member must exist verbatim in the upstream slice: no invented fields. */
function projectionProblems(upstreamBytes: string, projection: { readonly name: string; readonly from: number; readonly to: number }, vendoredBytes: string, vendoredPath: string): string[] {
	const slice = lines(upstreamBytes).slice(projection.from - 1, projection.to).join("\n");
	const section = projectSection(vendoredBytes);
	if (section === "") return [`${vendoredPath}: transformedRegion declares a ${projection.name} projection but the vendored file has none`];
	const problems: string[] = [];
	for (const rawLine of lines(section)) {
		const line = rawLine.trim();
		if (line === "" || line.startsWith("//") || line === "{" || line === "}" || line.startsWith("export interface ")) continue;
		if (!slice.includes(line)) problems.push(`${vendoredPath}: projected member ${JSON.stringify(line)} does not exist in ${projection.name}@${projection.from}-${projection.to}`);
	}
	return problems;
}
