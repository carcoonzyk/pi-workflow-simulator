import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/**
 * The documentation command audit (pi-workflow-simulator#66 item A2).
 *
 * The hard cutover (#68) deleted the scenario-module loader, so `run <x>.ts` is not a
 * slow path any more - it is an exit-2 refusal named `scenario.unsupported-format`.
 * Prose that still shows a `.ts` command teaches a caller a command that cannot work,
 * and prose is not covered by any other guard: the code-side guard
 * (`test/guards/no-legacy-scenario-path.test.ts`) proves the mechanism is gone, but
 * only a scan of the pages can prove the pages agree.
 *
 * The rule is deliberately one-sided:
 *
 * - a **command line** that hands a `.ts`/`.js`/`.mjs` path to `run`/`validate` (or an
 *   old `--scenario <x>.ts` flag) is a finding;
 * - prose that merely *names* a retired path (``scenarios/r9/foo.ts`` in a migration
 *   table) is not a command and stays legal - the pages must still be able to describe
 *   history;
 * - an executable retired command may only survive inside a section that is listed in
 *   `ALLOWED_HISTORICAL_COMMANDS` **and** carries an explicit retirement marker. The
 *   list is compared both ways, so a stale row fails as loudly as an undeclared hit:
 *   the whitelist cannot silently grow, and it cannot quietly rot.
 *
 * Today the list is empty: no page needs an executable retired command, because every
 * page can state the JSON replacement instead.
 */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** A retired-module command: the CLI binary, a subcommand, and a non-JSON path. */
const RETIRED_COMMAND =
  /\bpi-workflow-simulator\s+(?:run|validate)\b[^\n]*\.(?:ts|js|mjs|cjs)\b|\b--scenario(?:=|\s+)[^\s`'"]*\.(?:ts|js|mjs|cjs)\b/u;

/** A marker that says "this section is history, not an instruction". */
const RETIREMENT_MARKER = /(?:历史|已退役|已删除|retired|historical)/u;

interface HistoricalCommand {
  /** Repository-relative page, POSIX separators. */
  readonly page: string;
  /** The heading the command sits under; `(preamble)` before the first heading. */
  readonly section: string;
  /** The offending line, trimmed - the whitelist entry must match it exactly. */
  readonly command: string;
}

/**
 * The explicit allow-list. Empty on purpose: the cutover left no page that needs to
 * show an executable retired command, and adding one is a review decision, not an
 * accident. `test/docs/command-audit.test.ts` asserts this both ways.
 */
const ALLOWED_HISTORICAL_COMMANDS: readonly HistoricalCommand[] = [];

/** Every Markdown page the audit reads: the two root pages plus everything under docs/. */
function auditedPages(): string[] {
  const pages = ["README.md", "CHANGELOG.md"];
  const walk = (directory: string): void => {
    for (const entry of readdirSync(join(ROOT, directory), { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      const path = `${directory}/${entry.name}`;
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith(".md")) pages.push(path);
    }
  };
  walk("docs");
  return pages;
}

interface CommandHit extends HistoricalCommand {
  /** True when the enclosing section declares itself historical. */
  readonly markedHistorical: boolean;
}

/**
 * Splits a page into sections and reports every retired command line with the heading
 * it sits under. Fenced blocks are tracked so that a `#` comment inside a shell example
 * is not mistaken for a heading, and so that the marker is read from the same section
 * the reader sees.
 */
function scanPage(page: string): CommandHit[] {
  const lines = readFileSync(join(ROOT, page), "utf8").split("\n");
  const hits: CommandHit[] = [];
  let section = "(preamble)";
  let inFence = false;
  const sectionLines = new Map<string, string[]>();
  const current: string[] = [];
  const flush = (): void => {
    sectionLines.set(section, [...current]);
  };
  for (const line of lines) {
    if (/^\s*(?:```|~~~)/u.test(line)) {
      inFence = !inFence;
      current.push(line);
      continue;
    }
    if (!inFence && /^#{1,6}\s/u.test(line)) {
      flush();
      current.length = 0;
      section = line.replace(/^#+\s*/u, "").trim();
      // The heading itself is part of the section: a page may mark a section as
      // historical in its title ("历史：已退役的 TS 入口") and put the command below it.
      current.push(line);
      continue;
    }
    current.push(line);
    const match = line.match(RETIRED_COMMAND);
    if (match === null) continue;
    hits.push({
      page,
      section,
      command: line.trim(),
      markedHistorical: false,
    });
  }
  flush();
  return hits.map((hit) => ({
    ...hit,
    markedHistorical: RETIREMENT_MARKER.test((sectionLines.get(hit.section) ?? []).join("\n")),
  }));
}

function key(entry: HistoricalCommand): string {
  return `${entry.page}\u0000${entry.section}\u0000${entry.command}`;
}

test("no page shows a runnable retired-module command outside a declared historical section", () => {
  const hits = auditedPages().flatMap(scanPage);
  const unmarked = hits.filter((hit) => !hit.markedHistorical).map(key);
  assert.deepEqual(
    unmarked,
    [],
    `these command lines tell a caller to run a .ts/.js/.mjs scenario, which is an exit-2 refusal now: ${unmarked.join(" | ")}`,
  );
  // The page set is not vacuous: the audit really reads the two root pages and the
  // usage page, so "no hits" is a measurement over a non-empty domain.
  const pages = auditedPages();
  for (const required of ["README.md", "CHANGELOG.md", "docs/USAGE.md"]) {
    assert.equal(pages.includes(required), true, `${required} must be in the audited domain`);
  }
  assert.ok(
    pages.length >= 10,
    `the audit must cover the whole docs tree, saw ${String(pages.length)}`,
  );
});

test("every historical command is declared in the pinned allow-list, and every allow-list row still exists", () => {
  const declared = ALLOWED_HISTORICAL_COMMANDS.map(key).sort();
  const observed = auditedPages()
    .flatMap(scanPage)
    .filter((hit) => hit.markedHistorical)
    .map(key)
    .sort();
  assert.deepEqual(
    observed,
    declared,
    "the allow-list must equal the historical commands on disk: a hit that is not declared is undeclared, a row with no hit is stale",
  );
});

test("a section marked historical carries the JSON replacement or names the refusal", () => {
  // Two-way companion to the allow-list: a page that still walks a reader through a
  // retired command has to hand them the current command in the same section. Only
  // sections that actually carry a retired command are inspected.
  const hitsBySection = new Map<string, CommandHit[]>();
  for (const hit of auditedPages()
    .flatMap(scanPage)
    .filter((entry) => entry.markedHistorical)) {
    const id = `${hit.page}\u0000${hit.section}`;
    hitsBySection.set(id, [...(hitsBySection.get(id) ?? []), hit]);
  }
  for (const [id, hits] of hitsBySection) {
    const page = id.split("\u0000")[0] as string;
    const text = readFileSync(join(ROOT, page), "utf8");
    const heading = (id.split("\u0000")[1] as string).replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
    const sectionText = text.split(new RegExp(`^#{1,6}\\s*${heading}\\s*$`, "mu"))[1] ?? "";
    assert.match(
      sectionText,
      /(?:--catalog-id|\.scenario\.json|scenario\.unsupported-format)/u,
      `${page} §${id.split("\u0000")[1] as string} still shows ${hits[0]?.command ?? ""} without the current JSON command`,
    );
  }
});

test("the audit detects the retired form it forbids, and not the prose that legitimately names one", () => {
  // The pattern is pinned against the two shapes that matter: an executable command is
  // a hit, a path mention in a table is not. A pattern that matched everything (or
  // nothing) would make the three assertions above vacuous.
  assert.match("pi-workflow-simulator run /abs/scenario.ts --json", RETIRED_COMMAND);
  assert.match("pi-workflow-simulator validate scenarios/r9/foo.ts", RETIRED_COMMAND);
  assert.match("pi-workflow-simulator run --scenario /abs/old.ts", RETIRED_COMMAND);
  assert.equal(
    RETIRED_COMMAND.test(
      "pi-workflow-simulator run --catalog-id round-loop-gating/loop--stall",
    ),
    false,
  );
  assert.equal(
    RETIRED_COMMAND.test("pi-workflow-simulator validate /abs/scenario.scenario.json --json"),
    false,
  );
  assert.equal(RETIRED_COMMAND.test("| `scenarios/r9/foo.ts` | deleted by #68 |"), false);
});

test("the audited page set is the tree, not a hand-typed list", () => {
  // A page added under docs/ must join the audit automatically; otherwise a new page
  // could reintroduce the retired command by simply not being listed.
  const onDisk: string[] = [];
  const walk = (directory: string): void => {
    for (const entry of readdirSync(join(ROOT, directory), { withFileTypes: true })) {
      const path = `${directory}/${entry.name}`;
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith(".md"))
        onDisk.push(relative(ROOT, join(ROOT, path)).split("\\").join("/"));
    }
  };
  walk("docs");
  const audited = auditedPages().filter((page) => page !== "README.md" && page !== "CHANGELOG.md");
  assert.deepEqual(
    audited.sort(),
    onDisk.sort(),
    "the audit must read exactly the Markdown files under docs/",
  );
});
