/**
 * Frontmatter reader for agent definition files (authored, lane A2).
 *
 * A deliberately small subset of upstream pi-subagents `src/agents/frontmatter.ts`
 * (v0.82.0 / d85cc77024c745df19a84ed5b676ae2327331091): flat `key: value` pairs,
 * block/list values, quoted scalars and comment lines. It is not a YAML parser and
 * says so out loud: a construct outside the subset (folded or literal block
 * scalars, nested mappings) throws instead of yielding a plausible-looking wrong
 * value. Agent discovery feeds name resolution, so a silently mangled `aliases`
 * list would resolve a name that the real run rejects — exactly the false green
 * pi-workflow-simulator#7 section 1 forbids.
 *
 * Upstream parity notes: agent files without a parsable name/description are
 * skipped silently by upstream discovery (agents.ts:2170); this reader returns
 * the fields as-is and src/agents/catalog.ts turns that case into a diagnostic.
 */

export class AgentDefinitionFileError extends Error {
  constructor(origin: string, detail: string) {
    super(`agent definition ${origin}: ${detail}`);
    this.name = "AgentDefinitionFileError";
  }
}

export interface ParsedAgentFrontmatter {
  readonly fields: Readonly<Record<string, string>>;
  /** Markdown body after the closing delimiter; the future system prompt. */
  readonly body: string;
}

const DELIMITER = "---";
const KEY_LINE = /^([A-Za-z0-9_.-]+):(.*)$/u;
const BLOCK_SCALAR = /^[|>][+-]?$/u;

/** Reads one `---` frontmatter block; throws {@link AgentDefinitionFileError} on anything outside the subset. */
export function parseAgentFrontmatter(content: string, origin: string): ParsedAgentFrontmatter {
  const normalized = content.replace(/\r\n/gu, "\n");
  if (!normalized.startsWith(`${DELIMITER}\n`)) {
    throw new AgentDefinitionFileError(origin, "missing the leading '---' frontmatter block");
  }
  const end = normalized.indexOf(`\n${DELIMITER}`, DELIMITER.length);
  if (end === -1) throw new AgentDefinitionFileError(origin, "frontmatter block is not closed by '---'");
  const block = normalized.slice(DELIMITER.length + 1, end);
  const body = normalized.slice(end + DELIMITER.length + 1).replace(/^\n+/u, "");

  const fields: Record<string, string> = {};
  let currentKey: string | undefined;
  const lines = block.split("\n");
  for (const [index, rawLine] of lines.entries()) {
    const trimmed = rawLine.trim();
    if (trimmed === "" || trimmed.startsWith("#")) continue;
    const indent = rawLine.length - rawLine.trimStart().length;
    if (indent > 0) {
      if (currentKey === undefined) {
        throw new AgentDefinitionFileError(origin, `indented content outside a key on frontmatter line ${index + 1}`);
      }
      // Block value (list items or a nested mapping): keep the raw item text so
      // frontmatterList() sees the same shape upstream stores.
      const existing = fields[currentKey] ?? "";
      fields[currentKey] = existing === "" ? trimmed : `${existing}\n${trimmed}`;
      continue;
    }
    const match = KEY_LINE.exec(rawLine);
    if (!match || match[1] === undefined) {
      throw new AgentDefinitionFileError(origin, `unparseable frontmatter line ${index + 1}: ${trimmed}`);
    }
    const key = match[1];
    const value = (match[2] ?? "").trim();
    if (BLOCK_SCALAR.test(value)) {
      throw new AgentDefinitionFileError(origin, `unsupported block scalar for '${key}' on frontmatter line ${index + 1}`);
    }
    currentKey = key;
    fields[key] = unquote(value);
  }
  return { fields, body };
}

/**
 * Splits a frontmatter list value. Mirrors upstream `parseFrontmatterList`
 * (agents.ts consumes it for `aliases`/`alias`): block items, comma separated
 * values, trailing `#comment` on unquoted block items, quoted values kept whole.
 */
export function frontmatterList(raw: string | undefined): string[] | undefined {
  if (raw === undefined) return undefined;
  return raw
    .split("\n")
    .flatMap((line) => {
      const value = line.trim();
      const listItem = /^-\s+(.+)$/u.exec(value)?.[1];
      const item = listItem === undefined || /^["']/u.test(listItem) ? (listItem ?? value) : listItem.replace(/(?:^|\s)#.*$/u, "");
      return item.split(",");
    })
    .map((value) => value.trim())
    .filter(Boolean);
}

/**
 * Canonicalizes a parsed alias list exactly the way upstream does at parse time:
 * trim each entry, drop blanks, dedupe, drop the agent's own name; an empty result
 * becomes `undefined`.
 *
 * Source identity (pi-workflow-simulator#16 — the one authored copy of an upstream
 * rule in this repository):
 *   pi-subagents v0.82.0, commit d85cc77024c745df19a84ed5b676ae2327331091,
 *   src/agents/agents.ts, sha256
 *   98455d46a56551fad67982c6e02957321f05416bea211594347900aafef9090e,
 *   module-private `normalizeAgentAliases` at lines 725-729 (inclusive), MIT.
 *
 * Why this is authored here instead of carried: the upstream helper is
 * module-private, so carrying it would need an `export { … }` statement inside the
 * vendored file, and the manifest grammar has no channel for authored non-type
 * bytes (the header accepts imports/blank lines only, and the type projection is
 * rebuilt from the declared upstream member lines — see docs/vendor-manifest.md).
 * Extending the grammar for five lines was rejected, so route B pins this copy.
 *
 * The pin is measured, not asserted in prose: test/agents/alias-diff.test.ts reads
 * lines 725-729 out of the baseline checkout, executes them and compares outputs
 * case by case; test/agents/alias-diff-negative.test.ts fails loudly (never skips)
 * when the checkout is absent, on another commit or reshaped; and catalog.ts is the
 * only caller, so this rule exists once.
 */
export function canonicalAgentAliases(
  rawAliases: readonly string[] | undefined,
  agentName: string,
): string[] | undefined {
  const aliases = [...new Set((rawAliases ?? []).map((alias) => alias.trim()).filter(Boolean))].filter(
    (alias) => alias !== agentName,
  );
  return aliases.length > 0 ? aliases : undefined;
}

function unquote(value: string): string {
  if (value.length >= 2) {
    const first = value[0];
    const last = value[value.length - 1];
    if ((first === "'" && last === "'") || (first === '"' && last === '"')) return value.slice(1, -1);
  }
  return value;
}
