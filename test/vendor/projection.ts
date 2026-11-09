/**
 * Declared type projections: derived emission and per-declaration validation.
 *
 * A projection carries a *narrowed* upstream declaration: the interface at the
 * declared upstream span, filtered down to the members the vendored code reads.
 * Both facts live in the manifest rule (which span, which members), so the
 * expected block is rebuilt from upstream bytes alone. The committed block is
 * compared against that rebuild, member line by member line, and nothing is read
 * back out of the vendored file - that self-reference is what made a projection
 * unable to fail its own gate (pi-workflow-simulator#17, review R4).
 *
 * Emission order is the upstream declaration order, never the order written in the
 * rule: one member set has exactly one canonical text.
 */
export const PROJECTION_MARKER = "// --- type projection: ";

/** One emitted declaration: the upstream span it narrows and the members it keeps. */
export interface ProjectionDeclaration {
	readonly name: string;
	readonly from: number;
	readonly to: number;
	/** Member names retained from the upstream declaration; emission follows upstream order. */
	readonly members: readonly string[];
}

interface SpanMember {
	readonly name: string;
	readonly text: string;
}

interface DeclarationSpan {
	readonly header: string;
	readonly members: readonly SpanMember[];
}

interface ParsedDeclaration {
	readonly name: string;
	readonly header: string;
	readonly body: readonly string[];
}

const INTERFACE_HEADER = /^export interface ([A-Za-z_$][A-Za-z0-9_$]*)(?: extends [A-Za-z0-9_$.<>]+)? \{$/u;
const MEMBER_LINE = /^\s*([A-Za-z_$][A-Za-z0-9_$]*)\??\s*:/u;
const DOC_LINE = /^\s*(?:\/\*|\*|\/\/)/u;

function lines(bytes: string): string[] {
	return bytes.split("\n");
}

function message(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/**
 * The declared span as it exists upstream. Throws unless the span is exactly one
 * whole interface declaration: a span that starts on a member, ends before the
 * closing brace, or reads as a different name cannot describe a projection.
 */
function spanOf(upstreamLines: readonly string[], declaration: ProjectionDeclaration): DeclarationSpan {
	const where = `projection ${declaration.name}@${declaration.from}-${declaration.to}`;
	const span = upstreamLines.slice(declaration.from - 1, declaration.to);
	const header = span[0] ?? "";
	if (INTERFACE_HEADER.exec(header)?.[1] !== declaration.name) {
		throw new Error(`${where} does not start at "export interface ${declaration.name} {" (found ${JSON.stringify(header)})`);
	}
	if ((span[span.length - 1] ?? "").trim() !== "}") {
		throw new Error(`${where} does not end at the declaration's closing brace`);
	}
	if (new Set(declaration.members).size !== declaration.members.length) {
		const repeated = declaration.members.filter((name, index) => declaration.members.indexOf(name) !== index)[0];
		throw new Error(`${where} lists ${JSON.stringify(repeated)} more than once`);
	}
	const members: SpanMember[] = [];
	const seen = new Set<string>();
	for (const raw of span.slice(1, -1)) {
		if (raw.trim() === "" || DOC_LINE.test(raw)) continue;
		const member = MEMBER_LINE.exec(raw)?.[1];
		if (member === undefined) throw new Error(`${where} carries a line that is not a member declaration: ${JSON.stringify(raw)}`);
		if (seen.has(member)) throw new Error(`${where} declares ${JSON.stringify(member)} more than once upstream`);
		seen.add(member);
		members.push({ name: member, text: raw });
	}
	for (const kept of declaration.members) {
		if (!seen.has(kept)) throw new Error(`${where} keeps a member that is not declared upstream: ${JSON.stringify(kept)}`);
	}
	return { header, members };
}

export function projectionMarker(declarations: readonly ProjectionDeclaration[]): string {
	return PROJECTION_MARKER + declarations.map((declaration) => `${declaration.name}@${declaration.from}-${declaration.to}`).join(", ");
}

/** The exact projection block the committed file must carry, derived from upstream plus the rule. */
export function renderProjection(upstreamBytes: string, declarations: readonly ProjectionDeclaration[]): string {
	const upstreamLines = lines(upstreamBytes);
	const blocks = declarations.map((declaration) => {
		const span = spanOf(upstreamLines, declaration);
		const kept = span.members.filter((member) => declaration.members.includes(member.name));
		return `${[span.header, ...kept.map((member) => member.text), "}"].join("\n")}\n`;
	});
	return `${projectionMarker(declarations)}\n${blocks.join("\n")}`;
}

/** The committed projection block, from its marker to the end of the file. */
export function projectionSection(vendoredBytes: string): string {
	const index = vendoredBytes.indexOf(PROJECTION_MARKER);
	return index < 0 ? "" : vendoredBytes.slice(index);
}

/**
 * Every problem with the committed projection block, named by declaration and
 * member. Byte equality with the derived block is the final word; the structural
 * pass exists so a failure names the declaration, the member and the drift
 * instead of printing two opaque blobs.
 */
export function projectionProblems(
	upstreamBytes: string,
	declarations: readonly ProjectionDeclaration[],
	vendoredBytes: string,
	vendoredPath: string,
): string[] {
	const section = projectionSection(vendoredBytes);
	if (declarations.length === 0) {
		return section === "" ? [] : [`${vendoredPath}: the vendored file carries a projection block but transformedRegion declares none`];
	}
	if (section === "") {
		return [`${vendoredPath}: transformedRegion declares ${declarations.length} projection declaration(s) but the vendored file carries no projection block`];
	}
	let expected: string;
	try {
		expected = renderProjection(upstreamBytes, declarations);
	} catch (error) {
		return [`${vendoredPath}: ${message(error)}`];
	}
	const problems = compareProjection(section, declarations, upstreamBytes, vendoredPath);
	if (problems.length === 0 && section !== expected) {
		problems.push(`${vendoredPath}: projection block differs from the derived bytes (${firstDifference(section, expected)})`);
	}
	return problems;
}

function firstDifference(actual: string, expected: string): string {
	const actualLines = lines(actual);
	const expectedLines = lines(expected);
	const index = actualLines.findIndex((line, position) => line !== expectedLines[position]);
	return `line ${index + 1}: derived ${JSON.stringify(expectedLines[index])}, committed ${JSON.stringify(actualLines[index])}`;
}

function parseProjection(section: string): { declarations: ParsedDeclaration[]; problems: string[] } {
	const problems: string[] = [];
	const declarations: ParsedDeclaration[] = [];
	const body = lines(section).slice(1);
	for (let index = 0; index < body.length; index += 1) {
		const line = body[index] ?? "";
		if (line.trim() === "") continue;
		const header = INTERFACE_HEADER.exec(line)?.[1];
		if (header === undefined) {
			problems.push(`${JSON.stringify(line)} is outside any projection declaration`);
			continue;
		}
		const members: string[] = [];
		let cursor = index + 1;
		let closed = false;
		for (; cursor < body.length; cursor += 1) {
			const current = body[cursor] ?? "";
			if (current.trim() === "}") {
				closed = true;
				break;
			}
			members.push(current);
		}
		if (!closed) problems.push(`declaration ${JSON.stringify(header)} is not closed`);
		declarations.push({ name: header, header: line, body: members });
		index = cursor;
	}
	return { declarations, problems };
}

function compareProjection(section: string, declarations: readonly ProjectionDeclaration[], upstreamBytes: string, vendoredPath: string): string[] {
	const problems: string[] = [];
	const [actualMarker] = lines(section);
	const expectedMarker = projectionMarker(declarations);
	if (actualMarker !== expectedMarker) {
		problems.push(`${vendoredPath}: projection marker ${JSON.stringify(actualMarker)} does not describe ${JSON.stringify(expectedMarker)}`);
	}
	const parsed = parseProjection(section);
	for (const problem of parsed.problems) problems.push(`${vendoredPath}: ${problem}`);
	const upstreamLines = lines(upstreamBytes);
	declarations.forEach((declaration, index) => {
		const actual = parsed.declarations[index];
		if (actual === undefined) {
			problems.push(`${vendoredPath}: declaration ${JSON.stringify(declaration.name)} is missing from the projection block`);
			return;
		}
		if (actual.name !== declaration.name) {
			problems.push(`${vendoredPath}: projection position ${index + 1} is ${JSON.stringify(actual.name)}, expected ${JSON.stringify(declaration.name)}`);
			return;
		}
		let span: DeclarationSpan;
		try {
			span = spanOf(upstreamLines, declaration);
		} catch (error) {
			problems.push(`${vendoredPath}: ${message(error)}`);
			return;
		}
		if (actual.header !== span.header) {
			problems.push(`${vendoredPath}: declaration ${JSON.stringify(declaration.name)} header drifted: expected ${JSON.stringify(span.header)}, found ${JSON.stringify(actual.header)}`);
		}
		problems.push(...memberProblems(declaration, span, actual, vendoredPath));
	});
	for (const extra of parsed.declarations.slice(declarations.length)) {
		problems.push(`${vendoredPath}: undeclared projection declaration ${JSON.stringify(extra.name)}`);
	}
	return problems;
}

function memberProblems(declaration: ProjectionDeclaration, span: DeclarationSpan, actual: ParsedDeclaration, vendoredPath: string): string[] {
	const where = `${vendoredPath}: declaration ${JSON.stringify(declaration.name)}`;
	const problems: string[] = [];
	const expected = span.members.filter((member) => declaration.members.includes(member.name));
	const committed: SpanMember[] = [];
	const seen = new Set<string>();
	for (const raw of actual.body) {
		if (raw.trim() === "") {
			problems.push(`${where} carries a blank line where a member belongs`);
			continue;
		}
		const member = MEMBER_LINE.exec(raw)?.[1];
		if (member === undefined) {
			problems.push(`${where} line ${JSON.stringify(raw)} is not a member declaration`);
			continue;
		}
		if (seen.has(member)) problems.push(`${where} declares ${JSON.stringify(member)} more than once`);
		seen.add(member);
		committed.push({ name: member, text: raw });
	}
	for (const member of committed) {
		if (!expected.some((candidate) => candidate.name === member.name)) {
			problems.push(`${where} member ${JSON.stringify(member.name)} is not declared in ${declaration.name}@${declaration.from}-${declaration.to}`);
		}
	}
	for (const member of expected) {
		const found = committed.find((candidate) => candidate.name === member.name);
		if (found === undefined) {
			problems.push(`${where} is missing declared member ${JSON.stringify(member.name)}`);
			continue;
		}
		if (found.text !== member.text) {
			problems.push(`${where} member ${JSON.stringify(member.name)} changed: upstream ${JSON.stringify(member.text)}, committed ${JSON.stringify(found.text)}`);
		}
	}
	if (problems.length === 0 && committed.length === expected.length) {
		const committedOrder = committed.map((member) => member.name).join(",");
		const expectedOrder = expected.map((member) => member.name).join(",");
		if (committedOrder !== expectedOrder) problems.push(`${where} members are reordered (upstream order: ${expectedOrder})`);
	}
	return problems;
}
