import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  EXCLUDED_DIRECTORIES,
  PAGE_ROOTS,
  RETIRED_COMMAND,
  auditedPages,
  auditHits,
  key,
  scanPage,
  type CommandHit,
  type HistoricalCommand,
} from "./command-pages.ts";

/**
 * The documentation command audit (pi-workflow-simulator#66 items A2 and B2).
 *
 * The hard cutover (#68) deleted the scenario-module loader, so `run <x>.ts` is not a
 * slow path any more - it is an exit-2 refusal named `scenario.unsupported-format`.
 * Prose that still shows a `.ts` command teaches a caller a command that cannot work,
 * and prose is not covered by any other guard: the code-side guard
 * (`test/guards/no-legacy-scenario-path.test.ts`) proves the mechanism is gone, but
 * only a scan of the pages can prove the pages agree.
 *
 * Review round 0 of the phase acceptance (C7) rejected the first version of this guard
 * for a domain escape: it read README + CHANGELOG + `docs/**` while claiming "no page",
 * so a retired command written into `CONTEXT.md` or into the shipped
 * `scenarios/catalog/<family>/SOURCE.md` was invisible (measured: 5/5 still green). The
 * domain now lives in `test/docs/command-pages.ts` and covers the repository-root
 * pages, `docs/**` and `scenarios/catalog/**`; the last two tests below pin the
 * domain both ways and exercise the shape that escaped.
 *
 * The rule is deliberately one-sided:
 *
 * - a **command line** that hands a `.ts`/`.js`/`.mjs` path to `run`/`validate` (or
 *   an old `--scenario <x>.ts` flag) is a finding;
 * - prose that merely *names* a retired path (`scenarios/r9/foo.ts` in a migration
 *   table) is not a command and stays legal - the pages must still be able to
 *   describe history;
 * - an executable retired command may only survive inside a section that is listed in
 *   `ALLOWED_HISTORICAL_COMMANDS` **and** carries an explicit retirement marker. The
 *   list is compared both ways, so a stale row fails as loudly as an undeclared hit.
 *
 * Today the list is empty: no page needs an executable retired command, because every
 * page can state the JSON replacement instead.
 */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

/**
 * The explicit allow-list. Empty on purpose: the cutover left no page that needs to
 * show an executable retired command, and adding one is a review decision, not an
 * accident. The second test asserts this both ways.
 */
const ALLOWED_HISTORICAL_COMMANDS: readonly HistoricalCommand[] = [];

test("no page shows a runnable retired-module command outside a declared historical section", () => {
  const hits = auditHits(ROOT);
  const unmarked = hits.filter((hit) => !hit.markedHistorical).map(key);
  assert.deepEqual(
    unmarked,
    [],
    `these command lines tell a caller to run a .ts/.js/.mjs scenario, which is an exit-2 refusal now: ${unmarked.join(" | ")}`,
  );
  // The page set is not vacuous: it really reads the pages a caller can reach,
  // including the ones that ship inside the package.
  const pages = auditedPages(ROOT);
  for (const required of [
    "README.md",
    "CHANGELOG.md",
    "CONTEXT.md",
    "RETROFIT.md",
    "docs/USAGE.md",
    "scenarios/catalog/workflow-verdict-routing/SOURCE.md",
    "scenarios/catalog/round-loop-gating/SOURCE.md",
    "scenarios/catalog/governed-lane-barrier/SOURCE.md",
  ]) {
    assert.equal(pages.includes(required), true, `${required} must be in the audited domain`);
  }
  assert.ok(pages.length >= 10, `the audit must cover the whole declared page domain, saw ${String(pages.length)}`);
});

test("every historical command is declared in the pinned allow-list, and every allow-list row still exists", () => {
  const declared = ALLOWED_HISTORICAL_COMMANDS.map(key).sort();
  const observed = auditHits(ROOT)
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
  for (const hit of auditHits(ROOT).filter((entry) => entry.markedHistorical)) {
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
  assert.equal(RETIRED_COMMAND.test("pi-workflow-simulator run --catalog-id round-loop-gating/loop--stall"), false);
  assert.equal(RETIRED_COMMAND.test("pi-workflow-simulator validate /abs/scenario.scenario.json --json"), false);
  assert.equal(RETIRED_COMMAND.test("| `scenarios/r9/foo.ts` | deleted by #68 |"), false);
});

test("the audited page set is the tree of the three declared roots, not a hand-typed list", () => {
  // A page added under any root must join the audit automatically; otherwise a new
  // page could reintroduce the retired command by simply not being listed. The
  // enumeration here is written independently of `auditedPages` so the two can
  // disagree.
  const onDisk: string[] = [];
  const walk = (directory: string, recursive: boolean): void => {
    for (const entry of readdirSync(join(ROOT, directory), { withFileTypes: true })) {
      const path = directory === "" ? entry.name : `${directory}/${entry.name}`;
      if (entry.isDirectory()) {
        if (recursive && !EXCLUDED_DIRECTORIES.includes(entry.name)) walk(path, true);
      } else if (entry.name.endsWith(".md")) {
        onDisk.push(path);
      }
    }
  };
  for (const pageRoot of PAGE_ROOTS) walk(pageRoot.directory, pageRoot.recursive);
  assert.deepEqual(
    auditedPages(ROOT),
    [...new Set(onDisk)].sort(),
    "the audit must read exactly the Markdown pages of its declared roots",
  );
  for (const page of auditedPages(ROOT)) {
    for (const excluded of EXCLUDED_DIRECTORIES) {
      assert.equal(page.startsWith(excluded + "/"), false, `${page} lives in an excluded tree (${excluded})`);
    }
  }
});

test("a retired command on a shipped SOURCE.md or a repository-root page reds, not just under docs/", () => {
  // Synthetic positive control for the escape C7 measured: the same page *shapes* the
  // old domain missed, carrying the same forbidden line, must be found. The mirror is
  // built from the real pages (so the shape is the shipped shape, not a mock) in
  // /mnt/tmp, and the un-modified copy is the negative control.
  const mirror = mkdtempSync(join("/mnt/tmp", "pws-c6b-audit-mirror-"));
  const injected = "# 历史：已退役的入口\n\npi-workflow-simulator run /abs/legacy-scenario.ts\n";
  const shapes = [
    "CONTEXT.md",
    "RETROFIT.md",
    "docs/USAGE.md",
    "scenarios/catalog/workflow-verdict-routing/SOURCE.md",
    "scenarios/catalog/round-loop-gating/SOURCE.md",
  ] as const;
  try {
    for (const shape of shapes) {
      const copy = join(mirror, ...shape.split("/"));
      mkdirSync(dirname(copy), { recursive: true });
      copyFileSync(join(ROOT, ...shape.split("/")), copy);
    }
    for (const shape of shapes) {
      // The control is the delta, not an absolute count: whatever the real page already
      // carries is measured first, so exactly one new hit can only be the injected line.
      const before = scanPage(mirror, shape).length;
      const copy = join(mirror, ...shape.split("/"));
      writeFileSync(copy, readFileSync(copy, "utf8") + "\n" + injected);
      const hits = scanPage(mirror, shape);
      assert.equal(hits.length, before + 1, shape + ": the injected line must add exactly one hit");
      const added = hits[hits.length - 1];
      assert.deepEqual(
        added === undefined ? undefined : [added.page, added.section, added.command],
        [shape, "历史：已退役的入口", "pi-workflow-simulator run /abs/legacy-scenario.ts"],
        shape + ": a retired command on this page must be found and named (page/section/line)",
      );
      assert.equal(added?.markedHistorical, true, shape + ": the marker is read from the enclosing section");
    }
  } finally {
    rmSync(mirror, { recursive: true, force: true });
  }
});
