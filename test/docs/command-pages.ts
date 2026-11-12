/**
 * The Markdown page set the documentation command audit reads (lane C6b,
 * pi-workflow-simulator#66 blocker B2).
 *
 * #68 deleted the scenario-module loader, so `run <x>.ts` is an exit-2 refusal
 * named `scenario.unsupported-format`. The audit that forbids showing such a
 * command used to read three page families (README, CHANGELOG, `docs/**`) while it
 * claimed to protect "no page" - and the page families a caller can actually reach
 * include two more: the repository-root pages (`CONTEXT.md`, `RETROFIT.md`) and the
 * `SOURCE.md` pages that **ship inside the package** (`package.json` files:
 * `scenarios/catalog`). A retired command written on any of those escaped the audit
 * silently.
 *
 * The domain is therefore enumerated, not typed: the repository-root `*.md` files,
 * everything under `docs/`, and everything under `scenarios/catalog/`. Dependencies
 * and generated output (`node_modules`, `artifacts`, `.git`, `dist`, `coverage`) are
 * never pages, so they are never read - a tree walk that pulled in a scratch
 * `artifacts/` tree would make the guard depend on unrelated local output.
 *
 * This module exists so the audit's domain is one definition that a probe can also
 * call: the escape a reviewer demonstrated (write the retired command into
 * `CONTEXT.md`, guard stays green) has to be reproducible against the same code the
 * gate runs, in both directions.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** A retired-module command: the CLI binary, a subcommand, and a non-JSON path. */
export const RETIRED_COMMAND =
  /\bpi-workflow-simulator\s+(?:run|validate)\b[^\n]*\.(?:ts|js|mjs|cjs)\b|\b--scenario(?:=|\s+)[^\s`'"]*\.(?:ts|js|mjs|cjs)\b/u;

/** A marker that says "this section is history, not an instruction". */
export const RETIREMENT_MARKER = /(?:历史|已退役|已删除|retired|historical)/u;

/** Directories that hold dependencies or generated output, never pages. */
export const EXCLUDED_DIRECTORIES: readonly string[] = ["node_modules", "artifacts", ".git", "dist", "coverage"];

/** The three page roots the audit declares, in the order they are read. */
export const PAGE_ROOTS: readonly { readonly directory: string; readonly recursive: boolean; readonly why: string }[] = [
  { directory: "", recursive: false, why: "repository-root pages: README, CHANGELOG, CONTEXT, RETROFIT" },
  { directory: "docs", recursive: true, why: "the documentation tree" },
  { directory: "scenarios/catalog", recursive: true, why: "the SOURCE.md pages that ship inside the package" },
];

export interface HistoricalCommand {
  /** Repository-relative page, POSIX separators. */
  readonly page: string;
  /** The heading the command sits under; `(preamble)` before the first heading. */
  readonly section: string;
  /** The offending line, trimmed - an allow-list entry must match it exactly. */
  readonly command: string;
}

export interface CommandHit extends HistoricalCommand {
  /** True when the enclosing section declares itself historical. */
  readonly markedHistorical: boolean;
}

function collect(root: string, directory: string, recursive: boolean, pages: string[]): void {
  const absolute = directory === "" ? root : join(root, directory);
  for (const entry of readdirSync(absolute, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name))) {
    const page = directory === "" ? entry.name : `${directory}/${entry.name}`;
    if (entry.isDirectory()) {
      if (recursive && !EXCLUDED_DIRECTORIES.includes(entry.name)) collect(root, page, recursive, pages);
      continue;
    }
    if (entry.name.endsWith(".md")) pages.push(page);
  }
}

/** Every Markdown page in the declared domain, sorted and de-duplicated. */
export function auditedPages(root: string): string[] {
  const pages: string[] = [];
  for (const pageRoot of PAGE_ROOTS) collect(root, pageRoot.directory, pageRoot.recursive, pages);
  return [...new Set(pages)].sort();
}

/**
 * Splits a page into sections and reports every retired command line with the heading
 * it sits under. Fenced blocks are tracked so that a `#` comment inside a shell
 * example is not mistaken for a heading, and so that the marker is read from the same
 * section the reader sees.
 */
export function scanPage(root: string, page: string): CommandHit[] {
  const lines = readFileSync(join(root, page), "utf8").split("\n");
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
      // historical in its title and put the command below it.
      current.push(line);
      continue;
    }
    current.push(line);
    if (!RETIRED_COMMAND.test(line)) continue;
    hits.push({ page, section, command: line.trim(), markedHistorical: false });
  }
  flush();
  return hits.map((hit) => ({
    ...hit,
    markedHistorical: RETIREMENT_MARKER.test((sectionLines.get(hit.section) ?? []).join("\n")),
  }));
}

/** The identity an allow-list row must spell exactly. */
export function key(entry: HistoricalCommand): string {
  return `${entry.page}\u0000${entry.section}\u0000${entry.command}`;
}

/** Every hit in the domain, in page order. */
export function auditHits(root: string): CommandHit[] {
  return auditedPages(root).flatMap((page) => scanPage(root, page));
}
