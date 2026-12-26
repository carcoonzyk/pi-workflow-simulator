import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ReleaseError } from "./errors.mjs";

/**
 * Shared anchor helpers for the public-tree adaptation rules (pi-workflow-simulator#157).
 * Every rule matches exactly once; a drifted source test refuses the build by name.
 */
const HERE = dirname(fileURLToPath(import.meta.url));
const TEMPLATE_DIR = join(HERE, "..", "templates");

export function template(name) {
  return readFileSync(join(TEMPLATE_DIR, name), "utf8");
}

export function adaptMissing(rule, file, detail) {
  return new ReleaseError("adapt-anchor-missing", `${rule}: ${file}: ${detail}`);
}

export function uniqueIndex(file, rule, text, marker, kind) {
  const index = text.indexOf(marker);
  if (index === -1) throw adaptMissing(rule, file, `${kind} not found: ${JSON.stringify(marker.slice(0, 80))}`);
  if (text.indexOf(marker, index + 1) !== -1) {
    throw new ReleaseError("adapt-anchor-ambiguous", `${rule}: ${file}: ${kind} matched more than once`);
  }
  return index;
}

export function replaceLiteral(file, rule, text, oldText, newText) {
  const index = uniqueIndex(file, rule, text, oldText, "anchor");
  return `${text.slice(0, index)}${newText}${text.slice(index + oldText.length)}`;
}

export function replaceSlice(file, rule, text, startMarker, endMarker, replacement, includeEnd = false) {
  const start = uniqueIndex(file, rule, text, startMarker, "start marker");
  const end = uniqueIndex(file, rule, text, endMarker, "end marker");
  if (end < start) throw adaptMissing(rule, file, "end marker precedes the start marker");
  const after = includeEnd ? end + endMarker.length : end;
  return `${text.slice(0, start)}${replacement}${text.slice(after)}`;
}

export function replaceAllLiteral(file, rule, text, oldText, newText, expectedCount) {
  const parts = text.split(oldText);
  const found = parts.length - 1;
  if (found !== expectedCount) {
    throw adaptMissing(rule, file, `expected ${expectedCount} anchors but found ${found}: ${JSON.stringify(oldText.slice(0, 80))}`);
  }
  return parts.join(newText);
}

export function adaptExisting(files, file, mutate) {
  const buffer = files.get(file);
  if (buffer === undefined) return false;
  const text = buffer.toString("utf8");
  const next = mutate(text);
  if (next !== text) files.set(file, Buffer.from(next, "utf8"));
  return true;
}
