import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadVendorManifest, sha256Bytes } from "../../src/vendor/manifest.ts";
import { vendorRepoRoot } from "./root.ts";
import { runWorkflowScript, WorkflowScriptError } from "../../src/vendor/pi-subagents/index.ts";
import { runWorkflowScript as rawRunWorkflowScript, WorkflowScriptError as RawWorkflowScriptError } from "../../src/vendor/pi-subagents/workflows/scripted-workflow.ts";
import {
	availableUpstream,
	BASELINE_COMMIT,
	declaredHeader,
	DEFAULT_UPSTREAM,
	expectedVendoredBytes,
	parseTransformedRegion,
	readUpstreamCommit,
	upstreamProvenanceProblems,
} from "./provenance.ts";

const ROOT = vendorRepoRoot();
const UPSTREAM = availableUpstream(ROOT);

test("the barrel forwards the vendored kernel itself, not a wrapper", () => {
	assert.equal(runWorkflowScript, rawRunWorkflowScript);
	assert.equal(WorkflowScriptError, RawWorkflowScriptError);
});

test("every manifest entry carries a machine-readable transformation rule", () => {
	const entries = loadVendorManifest(ROOT);
	assert.ok(entries.length >= 9, `expected the kernel plus its extractions, saw ${entries.length} entries`);
	const kernel = entries.find((entry) => entry.vendoredPath === "src/vendor/pi-subagents/workflows/scripted-workflow.ts");
	assert.ok(kernel, "the kernel entry must exist");
	assert.equal(kernel.upstreamPath, "src/workflows/scripted-workflow.ts");
	assert.equal(kernel.transformedRegion, "verbatim");
	const authored = entries.filter((entry) => entry.role === "authored");
	assert.deepEqual(
		authored.map((entry) => entry.vendoredPath),
		["src/vendor/pi-subagents/index.ts"],
	);
	for (const entry of authored) {
		assert.equal(entry.upstreamPath, undefined, "an authored entry must not claim upstream bytes");
	}
	const extracted = entries.filter((entry) => entry.role === "vendored" && entry.transformedRegion.startsWith("extract "));
	assert.ok(extracted.length >= 6, `expected the minimal dependency extractions, saw ${extracted.length}`);
	for (const entry of entries) {
		assert.doesNotThrow(() => parseTransformedRegion(entry.transformedRegion), `${entry.vendoredPath}: ${entry.transformedRegion}`);
	}
});

test("the vendored bytes are the upstream bytes under the declared rule", { skip: UPSTREAM === undefined ? `upstream checkout absent (${DEFAULT_UPSTREAM})` : false }, () => {
	assert.equal(readUpstreamCommit(UPSTREAM ?? ""), BASELINE_COMMIT, "the read-only checkout must be at the recorded baseline commit");
	const problems = upstreamProvenanceProblems({ root: ROOT, upstreamRoot: UPSTREAM });
	assert.deepEqual(problems, []);
});

test("the kernel is a byte-identical copy of the upstream baseline", { skip: UPSTREAM === undefined ? "upstream checkout absent" : false }, () => {
	const upstream = readFileSync(join(UPSTREAM ?? "", "src/workflows/scripted-workflow.ts"), "utf8");
	const vendored = readFileSync(join(ROOT, "src/vendor/pi-subagents/workflows/scripted-workflow.ts"), "utf8");
	assert.equal(vendored.length, upstream.length, "no byte may be added or dropped");
	assert.equal(sha256Bytes(vendored), sha256Bytes(upstream));
	assert.ok(vendored.includes("export async function runWorkflowScript"), "the vendored file must be the real kernel");
	assert.ok(vendored.length > 100_000, "the kernel is the 2742-line module, not a stand-in");
});

test("each extraction is exactly its declared upstream slices behind the declared header", { skip: UPSTREAM === undefined ? "upstream checkout absent" : false }, () => {
	for (const entry of loadVendorManifest(ROOT)) {
		if (entry.role === "authored" || entry.transformedRegion === "verbatim") continue;
		const rule = parseTransformedRegion(entry.transformedRegion);
		const upstreamBytes = readFileSync(join(UPSTREAM ?? "", entry.upstreamPath ?? ""), "utf8");
		const vendoredBytes = readFileSync(join(ROOT, entry.vendoredPath), "utf8");
		// The only committed input is the declared import header; the projection is derived.
		const expected = expectedVendoredBytes(upstreamBytes, rule, declaredHeader(rule, vendoredBytes));
		assert.equal(expected, vendoredBytes, `${entry.vendoredPath} drifted from its declared slices`);
	}
});

test("an absent upstream checkout degrades to manifest anchoring, never to a silent pass", () => {
	// Same entry point, upstream forced absent: the recorded digests are still
	// verified, so a tampered vendored file cannot ride the missing checkout.
	const problems = upstreamProvenanceProblems({ root: ROOT, upstreamRoot: undefined });
	const undefinedUpstream = problems.filter((problem) => problem.includes("upstream"));
	assert.deepEqual(undefinedUpstream, [], "manifest anchors must be self-sufficient");
	assert.deepEqual(upstreamProvenanceProblems({ root: ROOT, upstreamRoot: join(ROOT, "does-not-exist") }).filter((problem) => problem.includes("missing from the checkout")).length > 0, true);
});

test("the gate bites: a mutated vendored byte is named by the byte comparison", () => {
	// Positive control for the production assertion above. The fixture reuses the
	// real upstream file and only mutates the *vendored* copy, which is exactly the
	// drift the digest and the slice reconstruction must catch.
	const fixture = mkdtempSync("/mnt/tmp/pi-workflow-simulator-provenance-");
	try {
		const vendoredPath = "src/vendor/pi-subagents/runs/shared/host-step-status.ts";
		const source = readFileSync(join(ROOT, vendoredPath), "utf8");
		const tampered = source.replace("HOST_STEP_MAX_COUNT = 32;", "HOST_STEP_MAX_COUNT = 33;");
		assert.notEqual(tampered, source, "the mutation target must exist");
		mkdirSync(join(fixture, "src/vendor/manifest"), { recursive: true });
		mkdirSync(join(fixture, "src/vendor/pi-subagents/runs/shared"), { recursive: true });
		writeFileSync(join(fixture, vendoredPath), tampered);
		writeFileSync(
			join(fixture, "src/vendor/manifest/host-step-status.json"),
			JSON.stringify({
				upstreamPath: "src/runs/shared/host-step-status.ts",
				upstreamSha256: sha256Bytes(readFileSync(join(UPSTREAM ?? DEFAULT_UPSTREAM, "src/runs/shared/host-step-status.ts"))),
				vendoredPath,
				transformedRegion: "extract lines=20-20",
				vendoredSha256: sha256Bytes(tampered),
			}),
		);
		assert.ok(existsSync(join(fixture, vendoredPath)));

		const problems = upstreamProvenanceProblems({ root: fixture, upstreamRoot: UPSTREAM ?? DEFAULT_UPSTREAM });
		assert.equal(problems.length, 1, problems.join("; "));
		assert.match(problems[0] ?? "", /not the declared transformation/u);
		assert.match(problems[0] ?? "", /host-step-status\.ts/u);
	} finally {
		rmSync(fixture, { recursive: true, force: true });
	}
});

test("the gate bites on capability bytes hidden in a declared import header", () => {
	// The header is taken from the vendored file, so the digest and the slice
	// reconstruction both accept any header at all. Only the header rule can see
	// an injected statement, which is why the mutation lives exactly there.
	const fixture = mkdtempSync("/mnt/tmp/pi-workflow-simulator-provenance-");
	try {
		const vendoredPath = "src/vendor/pi-subagents/runs/shared/host-step-status.ts";
		const upstreamPath = "src/runs/shared/host-step-status.ts";
		const upstreamBytes = readFileSync(join(UPSTREAM ?? DEFAULT_UPSTREAM, upstreamPath), "utf8");
		const slice = upstreamBytes.split("\n").slice(19, 20).join("\n");
		// "acorn" is the locked dependency, so the header *shape* is the only detector here.
		const header = ['import { HOST_STEP_MAX_COUNT } from "acorn";', 'const injectedCapability = "hidden";'].join("\n");
		const tampered = `${header}\n${slice}\n`;
		mkdirSync(join(fixture, "src/vendor/manifest"), { recursive: true });
		mkdirSync(join(fixture, "src/vendor/pi-subagents/runs/shared"), { recursive: true });
		writeFileSync(join(fixture, vendoredPath), tampered);
		writeFileSync(
			join(fixture, "src/vendor/manifest/host-step-status.json"),
			JSON.stringify({
				upstreamPath,
				upstreamSha256: sha256Bytes(upstreamBytes),
				vendoredPath,
				transformedRegion: "extract header=2 lines=20-20",
				vendoredSha256: sha256Bytes(tampered),
			}),
		);

		const problems = upstreamProvenanceProblems({ root: fixture, upstreamRoot: UPSTREAM ?? DEFAULT_UPSTREAM });
		assert.deepEqual(problems, [`${vendoredPath}: header line 2 is neither an import nor blank: "const injectedCapability = \\"hidden\\";"`]);
	} finally {
		rmSync(fixture, { recursive: true, force: true });
	}
});

test("the header rule rejects a statement smuggled onto a one-line import", () => {
	// A header line used to be accepted as soon as it *started* with `import`, so
	// `import { X } from "./types.ts"; const injectedCapability = "hidden";` still
	// counted as "an import line". The rule now stops at the import's terminating
	// semicolon: nothing may follow it (review W-4).
	const fixture = mkdtempSync("/mnt/tmp/pi-workflow-simulator-provenance-");
	try {
		const vendoredPath = "src/vendor/pi-subagents/runs/shared/host-step-status.ts";
		const upstreamPath = "src/runs/shared/host-step-status.ts";
		const upstreamBytes = readFileSync(join(UPSTREAM ?? DEFAULT_UPSTREAM, upstreamPath), "utf8");
		const slice = upstreamBytes.split("\n").slice(19, 20).join("\n");
		const header = 'import { HOST_STEP_MAX_COUNT } from "./types.ts"; const injectedCapability = "hidden";';
		const tampered = `${header}\n${slice}\n`;
		mkdirSync(join(fixture, "src/vendor/manifest"), { recursive: true });
		mkdirSync(join(fixture, "src/vendor/pi-subagents/runs/shared"), { recursive: true });
		writeFileSync(join(fixture, vendoredPath), tampered);
		writeFileSync(
			join(fixture, "src/vendor/manifest/host-step-status.json"),
			JSON.stringify({
				upstreamPath,
				upstreamSha256: sha256Bytes(upstreamBytes),
				vendoredPath,
				transformedRegion: "extract header=1 lines=20-20",
				vendoredSha256: sha256Bytes(tampered),
			}),
		);

		const problems = upstreamProvenanceProblems({ root: fixture, upstreamRoot: UPSTREAM ?? DEFAULT_UPSTREAM });
		assert.deepEqual(problems, [`${vendoredPath}: header line 1 is neither an import nor blank: ${JSON.stringify(header)}`]);
	} finally {
		rmSync(fixture, { recursive: true, force: true });
	}
});

test("the gate bites on an upstream digest that no longer describes the checkout", () => {
	const fixture = mkdtempSync("/mnt/tmp/pi-workflow-simulator-provenance-");
	try {
		const vendoredPath = "src/vendor/pi-subagents/runs/shared/host-step-status.ts";
		const bytes = readFileSync(join(ROOT, vendoredPath), "utf8");
		mkdirSync(join(fixture, "src/vendor/manifest"), { recursive: true });
		mkdirSync(join(fixture, "src/vendor/pi-subagents/runs/shared"), { recursive: true });
		writeFileSync(join(fixture, vendoredPath), bytes);
		writeFileSync(
			join(fixture, "src/vendor/manifest/host-step-status.json"),
			JSON.stringify({
				upstreamPath: "src/runs/shared/host-step-status.ts",
				upstreamSha256: sha256Bytes("not the upstream file"),
				vendoredPath,
				transformedRegion: "extract lines=20-20",
				vendoredSha256: sha256Bytes(bytes),
			}),
		);
		const problems = upstreamProvenanceProblems({ root: fixture, upstreamRoot: UPSTREAM ?? DEFAULT_UPSTREAM });
		assert.equal(problems.length, 1, problems.join("; "));
		assert.match(problems[0] ?? "", /upstream bytes of src\/runs\/shared\/host-step-status\.ts do not match/u);
	} finally {
		rmSync(fixture, { recursive: true, force: true });
	}
});
