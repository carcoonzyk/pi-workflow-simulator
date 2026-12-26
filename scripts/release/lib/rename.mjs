import { readFileSync } from "node:fs";
import { ReleaseError } from "./errors.mjs";

function conflict(message, details = []) {
  return new ReleaseError("rename-map-conflict", message, details);
}

export function loadRenameMap(path) {
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new ReleaseError("rename-map-unreadable", `cannot read rename map ${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw conflict(`${path} must be a JSON object`);
  }
  if (parsed.schemaVersion !== 1) throw conflict(`${path}: schemaVersion must be 1`);
  if (!Array.isArray(parsed.entries)) throw conflict(`${path}: entries must be an array`);

  const byFrom = new Map();
  const byTo = new Map();
  const entries = [];
  for (const [index, raw] of parsed.entries.entries()) {
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
      throw conflict(`${path}: entry #${index} must be an object`);
    }
    const { kind, from, to } = raw;
    if (typeof kind !== "string" || kind.trim() === "") throw conflict(`${path}: entry #${index} needs kind`);
    if (typeof from !== "string" || from === "" || from.includes("\0")) {
      throw conflict(`${path}: entry #${index} needs a non-empty from`);
    }
    if (typeof to !== "string" || to === "" || to.includes("\0")) {
      throw conflict(`${path}: entry #${index} needs a non-empty to`);
    }
    if (from === to) throw conflict(`${path}: entry #${index} maps ${JSON.stringify(from)} to itself`);
    const priorTo = byFrom.get(from);
    if (priorTo !== undefined && priorTo !== to) {
      throw conflict(`${path}: from ${JSON.stringify(from)} maps to both ${JSON.stringify(priorTo)} and ${JSON.stringify(to)}`);
    }
    const priorFrom = byTo.get(to);
    if (priorFrom !== undefined && priorFrom !== from) {
      throw conflict(`${path}: to ${JSON.stringify(to)} is claimed by both ${JSON.stringify(priorFrom)} and ${JSON.stringify(from)}`);
    }
    if (priorTo === to && priorFrom === from) continue;
    byFrom.set(from, to);
    byTo.set(to, from);
    entries.push({ kind, from, to });
  }
  entries.sort((left, right) =>
    right.from.length !== left.from.length ? right.from.length - left.from.length : left.from < right.from ? -1 : 1,
  );
  return entries;
}

export function applyRenames(text, entries) {
  let output = text;
  for (const { from, to } of entries) output = output.split(from).join(to);
  return output;
}

export function renamePath(path, entries) {
  return applyRenames(path, entries);
}

export function assertPathMappings(mappings) {
  const seen = new Map();
  const details = [];
  for (const { oldPath, newPath } of mappings) {
    if (newPath.startsWith("/") || newPath.split("/").includes("..")) {
      details.push(`${oldPath} -> ${newPath}: unsafe public path`);
    }
    const prior = seen.get(newPath);
    if (prior !== undefined && prior !== oldPath) {
      details.push(`${oldPath} -> ${newPath}: collides with ${prior}`);
    } else {
      seen.set(newPath, oldPath);
    }
  }
  if (details.length > 0) throw new ReleaseError("rename-path-conflict", "renamed paths collide", details);
}
