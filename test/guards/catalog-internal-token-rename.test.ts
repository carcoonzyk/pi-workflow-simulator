import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/**
 * Internal-token anti-regression guard for the public catalog identities
 * (pi-workflow-simulator#162, decision #121).
 *
 * Decision #121 says every catalogId, family name, file name and witness/teeth/provenance
 * reference that embeds an internal project token must be renamed by the release map before
 * the public tree is generated; the public tree must carry none of the four tokens in those
 * structured fields. The generator enforces the same invariant fail-closed while building;
 * this test moves the failure earlier (merge time, internal CI) by scanning the source
 * catalog's structured fields and requiring every token-bearing identity to be covered by
 * the release tooling rename map and renamed to a token-free value.
 *
 * The public tree does not ship the release tooling directory and is already renamed. There the map
 * is absent, and the same scan asserts directly that the structured catalog is token-free -
 * the assertion is not skipped, only the rename-application branch changes.
 *
 * Prose (`meta.title`, `source.rationale`, issue references in `reviewRef`/`decisionRef`) is
 * intentionally out of scope; decision #121 assigns prose to #125.
 */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const CATALOG = join(ROOT, "scenarios", "catalog");
const INDEX_PATH = "scenarios/catalog/catalog.index.json";
const MAP_PATH = join(ROOT, "scripts", "release", "rename-map.json");
const INTERNAL_TOKEN = /aether|livingmemory|pi-bookmark|pi-inject/iu;
const INTERNAL_TOKEN_SOURCE = "aether|livingmemory|pi-bookmark|pi-inject";

interface RenameEntry {
  readonly kind: string;
  readonly from: string;
  readonly to: string;
}

function walk(directory: string): string[] {
  const found: string[] = [];
  const visit = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) visit(path);
      else found.push(path);
    }
  };
  visit(directory);
  return found;
}

function toPosix(path: string): string {
  return path.slice(ROOT.length + 1).split("\\").join("/");
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function stringField(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === "string" ? value : undefined;
}

function loadRenameEntries(): readonly RenameEntry[] | null {
  if (!existsSync(MAP_PATH)) return null;
  const parsed: unknown = JSON.parse(readFileSync(MAP_PATH, "utf8"));
  const map = asRecord(parsed);
  assert.equal(map.schemaVersion, 1, "the release tooling rename map must keep schemaVersion 1");
  assert.ok(Array.isArray(map.entries), "the release tooling rename map must carry an entries array");
  const entries: RenameEntry[] = [];
  const targets = new Set<string>();
  for (const [index, raw] of map.entries.entries()) {
    const entry = asRecord(raw);
    const kind = stringField(entry, "kind");
    const from = stringField(entry, "from");
    const to = stringField(entry, "to");
    assert.ok(kind !== undefined, `rename entry #${index} needs a string kind`);
    assert.ok(from !== undefined, `rename entry #${index} needs a string from`);
    assert.ok(to !== undefined, `rename entry #${index} needs a string to`);
    assert.notEqual(from, to, `rename entry #${index} maps ${from} to itself`);
    assert.equal(INTERNAL_TOKEN.test(to), false, `rename target must not carry an internal token: ${from} -> ${to}`);
    assert.equal(targets.has(to), false, `rename target ${to} is declared twice`);
    targets.add(to);
    entries.push({ kind, from, to });
  }
  return [...entries].sort((left, right) =>
    right.from.length !== left.from.length ? right.from.length - left.from.length : left.from < right.from ? -1 : 1,
  );
}

function applyRenames(value: string, entries: readonly RenameEntry[] | null): string {
  if (entries === null) return value;
  let output = value;
  for (const entry of entries) output = output.split(entry.from).join(entry.to);
  return output;
}

interface StructuredField {
  readonly field: string;
  readonly value: string | undefined;
}

function structuredFields(documentPath: string, document: unknown): StructuredField[] {
  const value = asRecord(document);
  if (documentPath === INDEX_PATH) {
    const rows = Array.isArray(value.scenarios) ? value.scenarios : [];
    return rows.flatMap((row, index) => {
      const record = asRecord(row);
      return [
        { field: `scenarios[${index}].reference`, value: stringField(record, "reference") },
        { field: `scenarios[${index}].case`, value: stringField(record, "case") },
        { field: `scenarios[${index}].path`, value: stringField(record, "path") },
      ];
    });
  }
  const segments = documentPath.split("/");
  if (segments.includes("teeth")) {
    return [
      { field: "reference", value: stringField(value, "reference") },
      { field: "caseName", value: stringField(value, "caseName") },
      { field: "witnessPath", value: stringField(value, "witnessPath") },
    ];
  }
  if (segments.includes("provenance")) {
    const target = asRecord(value.target);
    const documents = Array.isArray(value.documents) ? value.documents : [];
    return [
      { field: "carrier", value: stringField(value, "carrier") },
      { field: "target.path", value: stringField(target, "path") },
      ...documents.map((entry, index) => ({
        field: `documents[${index}]`,
        value: typeof entry === "string" ? entry : undefined,
      })),
    ];
  }
  const meta = asRecord(value.meta);
  const target = asRecord(value.target);
  const cases = Array.isArray(value.cases) ? value.cases : [];
  const teeth = asRecord(value.teeth);
  const controls = Array.isArray(teeth.controls) ? teeth.controls : [];
  return [
    { field: "meta.family", value: stringField(meta, "family") },
    { field: "meta.name", value: stringField(meta, "name") },
    { field: "meta.carrier", value: stringField(meta, "carrier") },
    { field: "target.path", value: stringField(target, "path") },
    ...cases.flatMap((entry, index) => [
      { field: `cases[${index}].name`, value: stringField(asRecord(entry), "name") },
    ]),
    ...controls.flatMap((entry, index) => {
      const control = asRecord(entry);
      return [
        { field: `teeth.controls[${index}].scenario`, value: stringField(control, "scenario") },
        { field: `teeth.controls[${index}].report`, value: stringField(control, "report") },
      ];
    }),
  ];
}

test("every structured catalog identity carrying an internal token is renamed to a token-free identity", () => {
  const entries = loadRenameEntries();
  if (entries !== null) {
    const required: readonly [string, string, string][] = [
      ["family", "pi-bookmark-construction", "bookmark-construction"],
      ["target", "pi-bookmark-finish.js", "bookmark-finish.js"],
      ["target", "pi-bookmark-wiring.js", "bookmark-wiring.js"],
      ["identifier", "pi-bookmark-42", "bookmark-42"],
      ["identifier", "pi-inject-64", "inject-64"],
      ["identifier", "pi-inject-65", "inject-65"],
    ];
    for (const [kind, from, to] of required) {
      const mapped: RenameEntry | undefined = entries.find((entry) => entry.from === from);
      assert.ok(mapped !== undefined, `rename-map must cover ${from} (pi-workflow-simulator#162)`);
      assert.equal(mapped.kind, kind, `rename-map kind for ${from}`);
      assert.equal(mapped.to, to, `rename-map target for ${from}`);
    }
  }
  const violations: string[] = [];
  let tokenBearing = 0;
  const check = (location: string, field: string, raw: string | undefined): void => {
    if (raw === undefined) return;
    const matches = raw.match(new RegExp(INTERNAL_TOKEN_SOURCE, "giu"));
    if (matches === null) return;
    tokenBearing += 1;
    const tokens = [...new Set(matches.map((match) => match.toLowerCase()))].join(", ");
    if (entries === null) {
      violations.push(`${location} ${field} still carries ${tokens}: ${JSON.stringify(raw)}`);
      return;
    }
    const renamed = applyRenames(raw, entries);
    if (renamed === raw) {
      violations.push(`${location} ${field} carries ${tokens} but no rename-map entry changes it: ${JSON.stringify(raw)}`);
    } else if (INTERNAL_TOKEN.test(renamed)) {
      violations.push(
        `${location} ${field} still carries an internal token after rename: ${JSON.stringify(raw)} -> ${JSON.stringify(renamed)}`,
      );
    }
  };
  const documents = walk(CATALOG)
    .filter((path) => path.endsWith(".json"))
    .map(toPosix)
    .sort();
  for (const documentPath of documents) {
    for (const segment of documentPath.split("/")) check(documentPath, "path segment", segment);
    const parsed: unknown = JSON.parse(readFileSync(join(ROOT, documentPath), "utf8"));
    for (const field of structuredFields(documentPath, parsed)) check(documentPath, field.field, field.value);
  }
  assert.deepEqual(violations, [], violations.join("\n"));
  if (entries !== null) {
    assert.ok(tokenBearing > 0, "the source catalog census is not vacuous: internal tokens exist and must be covered");
  }
});
