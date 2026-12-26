import { createHash } from "node:crypto";
import { ReleaseError } from "./errors.mjs";
import { decodeUtf8 } from "./sanitize.mjs";

function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function isCatalogJson(path) {
  return path.startsWith("scenarios/catalog/") && path.endsWith(".json");
}

function parseJsonFile(files, path) {
  try {
    return JSON.parse(files.get(path).toString("utf8"));
  } catch (error) {
    throw new ReleaseError(
      "catalog-json-invalid",
      `${path} is not valid JSON after rewriting: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function writeJson(files, path, value) {
  files.set(path, Buffer.from(`${JSON.stringify(value, null, 2)}\n`, "utf8"));
}

function targetSha(files, path, targetPath) {
  const bytes = files.get(targetPath);
  if (bytes === undefined) {
    throw new ReleaseError("catalog-target-missing", `${path} points at missing target ${targetPath}`);
  }
  return sha256(bytes);
}

export function rewriteCatalog(files, frozenPaths = new Set()) {
  const targetPaths = new Set();
  const captures = [];
  const digestPairs = new Map();

  for (const path of [...files.keys()].sort()) {
    if (!isCatalogJson(path)) continue;
    const value = parseJsonFile(files, path);
    if (!path.split("/").includes("teeth") && !path.split("/").includes("provenance")) {
      if (value.target !== undefined && typeof value.target.path === "string") {
        targetPaths.add(value.target.path);
        const newSha = targetSha(files, path, value.target.path);
        const oldSha = value.target.sha256;
        if (typeof oldSha === "string" && oldSha !== newSha) digestPairs.set(oldSha, newSha);
        captures.push({ path, kind: "scenario", newSha });
      }
      continue;
    }
    if (path.split("/").includes("provenance")) {
      if (value.target !== undefined && typeof value.target.path === "string") {
        targetPaths.add(value.target.path);
        const newSha = targetSha(files, path, value.target.path);
        const oldTarget = value.target.sha256;
        const oldAuthoring = value.authoring?.sha256;
        if (typeof oldTarget === "string" && oldTarget !== newSha) digestPairs.set(oldTarget, newSha);
        captures.push({ path, kind: "provenance", newSha, oldTarget, oldAuthoring });
      }
    }
  }

  if (digestPairs.size > 0) {
    const pairs = [...digestPairs.entries()].sort((a, b) => b[0].length - a[0].length);
    for (const [path, buffer] of files) {
      if (targetPaths.has(path) || frozenPaths.has(path) || buffer.includes(0)) continue;
      const text = decodeUtf8(buffer);
      if (text === null) continue;
      let next = text;
      for (const [oldSha, newSha] of pairs) next = next.split(oldSha).join(newSha);
      if (next !== text) files.set(path, Buffer.from(next, "utf8"));
    }
  }

  for (const capture of captures) {
    const value = parseJsonFile(files, capture.path);
    if (capture.kind === "scenario") {
      value.target.sha256 = capture.newSha;
    } else {
      value.target.sha256 = capture.newSha;
      if (value.authoring !== undefined && typeof value.authoring.sha256 === "string") {
        value.authoring.sha256 =
          capture.oldAuthoring === capture.oldTarget ? capture.newSha : capture.oldAuthoring;
      }
    }
    writeJson(files, capture.path, value);
  }

  for (const path of [...files.keys()].sort()) {
    if (!isCatalogJson(path) || !path.split("/").includes("teeth")) continue;
    const value = parseJsonFile(files, path);
    if (typeof value.witnessPath !== "string") continue;
    const witness = files.get(value.witnessPath);
    if (witness === undefined) {
      throw new ReleaseError("catalog-witness-missing", `${path} points at missing witness ${value.witnessPath}`);
    }
    value.witnessSha256 = sha256(witness);
    writeJson(files, path, value);
  }

  writeCatalogIndex(files);
}

function writeCatalogIndex(files) {
  const rows = [];
  const seen = new Set();
  for (const path of [...files.keys()].sort()) {
    if (!path.startsWith("scenarios/catalog/")) continue;
    const isPack = path.endsWith(".pack.json");
    const isSingle = path.endsWith(".scenario.json");
    if (!isPack && !isSingle) continue;
    const value = parseJsonFile(files, path);
    const family = value.meta?.family;
    if (typeof family !== "string") {
      throw new ReleaseError("catalog-index-invalid", `${path} has no meta.family`);
    }
    const digest = sha256(files.get(path));
    if (isSingle) {
      const name = value.meta.name;
      if (typeof name !== "string") throw new ReleaseError("catalog-index-invalid", `${path} has no meta.name`);
      const row = { reference: `${family}/${name}`, path, sha256: digest, case: name };
      const key = `${row.reference}\0${row.path}\0${row.case}`;
      if (seen.has(key)) throw new ReleaseError("catalog-index-invalid", `duplicate catalog row for ${row.reference}`);
      seen.add(key);
      rows.push(row);
      continue;
    }
    const carrier = value.meta.carrier;
    if (typeof carrier !== "string") throw new ReleaseError("catalog-index-invalid", `${path} has no meta.carrier`);
    if (!Array.isArray(value.cases) || value.cases.length === 0) {
      throw new ReleaseError("catalog-index-invalid", `${path} has no cases`);
    }
    for (const caseName of value.cases.map((entry) => entry?.name).sort()) {
      if (typeof caseName !== "string") throw new ReleaseError("catalog-index-invalid", `${path} has a case without a name`);
      const row = { reference: `${family}/${carrier}`, path, sha256: digest, case: caseName };
      const key = `${row.reference}\0${row.path}\0${row.case}`;
      if (seen.has(key)) throw new ReleaseError("catalog-index-invalid", `duplicate catalog row for ${row.reference}`);
      seen.add(key);
      rows.push(row);
    }
  }
  rows.sort((left, right) =>
    left.reference === right.reference
      ? left.case < right.case
        ? -1
        : left.case > right.case
          ? 1
          : 0
      : left.reference < right.reference
        ? -1
        : 1,
  );
  const index = { indexVersion: 1, contractVersion: 2, scenarios: rows };
  writeJson(files, "scenarios/catalog/catalog.index.json", index);
}
