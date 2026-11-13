/**
 * Ledger loader (pi-workflow-simulator#91; mechanism ADR #89 section 2).
 *
 * Flat files are read, validated and indexed; nothing is inferred. Three completeness
 * rules are enforced here because each of them is a way to hide a finding:
 *
 * - every shard the manifest declares must be read, and every shard on disk must be
 *   declared (a silently skipped shard is a blind spot, not a saving);
 * - one identity may be classified once (a second classification is a bypass);
 * - an exception must be complete, because an incomplete exception is a whitelist.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { validateProductionCascade } from "./cascade.mjs";
import { diagnostic } from "./errors.mjs";
import { validateManifest } from "./schema.mjs";
import { validateBaselineRecord, validateEntryFile, validateReanchorRecord } from "./schema-entries.mjs";

/**
 * @param {string} file
 * @returns {{ ok: true, value: unknown } | { ok: false, diagnostic: object }}
 */
function readJson(file, label) {
  if (!existsSync(file)) {
    return {
      ok: false,
      diagnostic: diagnostic("REGISTRY_MISSING", `ledger file is missing: ${label}`, { file, label }),
    };
  }
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    return {
      ok: false,
      diagnostic: diagnostic("REGISTRY_MISSING", `ledger file is unreadable: ${label}`, {
        file,
        label,
        reason: error instanceof Error ? error.message : String(error),
      }),
    };
  }
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (error) {
    return {
      ok: false,
      diagnostic: diagnostic("REGISTRY_SCHEMA_INVALID", `ledger file is not JSON: ${label}`, {
        file,
        label,
        reason: error instanceof Error ? error.message : String(error),
      }),
    };
  }
}

/**
 * Read a JSONL shard, one record per non-empty line.
 *
 * @param {string} file
 * @param {string} label
 * @param {(value: unknown, where: string) => { ok: true, record: object } | { ok: false, diagnostics: object[] }} validate
 * @returns {{ ok: true, records: object[] } | { ok: false, diagnostics: object[] }}
 */
function readJsonl(file, label, validate) {
  if (!existsSync(file)) {
    return { ok: false, diagnostics: [diagnostic("REGISTRY_MISSING", `ledger file is missing: ${label}`, { file, label })] };
  }
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    return {
      ok: false,
      diagnostics: [
        diagnostic("REGISTRY_MISSING", `ledger file is unreadable: ${label}`, {
          file,
          label,
          reason: error instanceof Error ? error.message : String(error),
        }),
      ],
    };
  }
  /** @type {object[]} */
  const records = [];
  /** @type {object[]} */
  const diagnostics = [];
  const lines = text.split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trim();
    if (line.length === 0) continue;
    const where = `${label}:${index + 1}`;
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch (error) {
      diagnostics.push(
        diagnostic("REGISTRY_SCHEMA_INVALID", `${where}: line is not JSON`, {
          where,
          reason: error instanceof Error ? error.message : String(error),
        }),
      );
      continue;
    }
    const validated = validate(parsed, where);
    if (validated.ok === false) diagnostics.push(...validated.diagnostics);
    else records.push(validated.record);
  }
  if (diagnostics.length > 0) return { ok: false, diagnostics };
  return { ok: true, records };
}

/**
 * Every `*.jsonl` under `baseline/`, as manifest-relative POSIX paths.
 *
 * @param {string} registryDir
 */
function listShardFiles(registryDir) {
  const dir = join(registryDir, "baseline");
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".jsonl"))
    .map((entry) => `baseline/${entry.name}`)
    .sort();
}

/**
 * An identity classified twice is a bypass: whichever rule a reader believes, the
 * other one is decorative.
 *
 * @param {Map<string, { where: string }>} index
 * @param {string} identity
 * @param {string} where
 * @returns {object | undefined}
 */
function duplicateClassification(index, identity, where) {
  const previous = index.get(identity);
  if (previous === undefined) return undefined;
  return diagnostic("REGISTRY_DUPLICATE_CLASSIFICATION", `identity is classified more than once: ${identity}`, {
    identity,
    first: previous.where,
    second: where,
  });
}

/**
 * Load and validate the whole ledger.
 *
 * @param {{ registryDir: string }} options
 */
export function loadRegistry({ registryDir }) {
  /** @type {object[]} */
  const diagnostics = [];
  const empty = {
    manifest: null,
    contract: [],
    exceptions: [],
    baseline: [],
    reanchors: [],
    productionCascade: { entries: [] },
    shards: { declared: [], visited: [] },
  };
  if (!existsSync(registryDir)) {
    return { ...empty, ok: false, diagnostics: [diagnostic("REGISTRY_MISSING", `ledger directory is missing: ${registryDir}`, { registryDir })] };
  }

  const manifestRead = readJson(join(registryDir, "manifest.json"), "manifest.json");
  if (manifestRead.ok === false) return { ...empty, ok: false, diagnostics: [manifestRead.diagnostic] };
  const manifestValidated = validateManifest(manifestRead.value);
  if (manifestValidated.ok === false) return { ...empty, ok: false, diagnostics: manifestValidated.diagnostics };
  const manifest = manifestValidated.manifest;

  // Shard set: declared vs on disk, both directions, plus duplicates in the manifest.
  const declared = [...manifest.baselineShards];
  const seenDeclared = new Set();
  for (const shard of declared) {
    if (seenDeclared.has(shard)) {
      diagnostics.push(diagnostic("REGISTRY_SHARD_DUPLICATE", `manifest declares the shard twice: ${shard}`, { shard }));
    }
    seenDeclared.add(shard);
  }
  const onDisk = listShardFiles(registryDir);
  for (const shard of declared) {
    if (!onDisk.includes(shard)) {
      diagnostics.push(diagnostic("REGISTRY_SHARD_MISSING", `manifest declares a shard that does not exist: ${shard}`, { shard }));
    }
  }
  for (const shard of onDisk) {
    if (!seenDeclared.has(shard)) {
      diagnostics.push(
        diagnostic("REGISTRY_SHARD_EXTRA", `shard exists that the manifest does not declare: ${shard}`, {
          shard,
          hint: "an unlisted shard would never be read, so its findings would look new every run",
        }),
      );
    }
  }

  const contractRead = readJson(join(registryDir, "public-contract.json"), "public-contract.json");
  if (contractRead.ok === false) diagnostics.push(contractRead.diagnostic);
  const manifestContract = contractRead.ok ? validateEntryFile(contractRead.value, { where: "public-contract.json", allowClassification: false }) : { ok: false, diagnostics: [] };
  if (manifestContract.ok === false) diagnostics.push(...manifestContract.diagnostics);

  const exceptionsRead = readJson(join(registryDir, "exceptions.json"), "exceptions.json");
  if (exceptionsRead.ok === false) diagnostics.push(exceptionsRead.diagnostic);
  const manifestExceptions = exceptionsRead.ok ? validateEntryFile(exceptionsRead.value, { where: "exceptions.json", allowClassification: true }) : { ok: false, diagnostics: [] };
  if (manifestExceptions.ok === false) diagnostics.push(...manifestExceptions.diagnostics);

  const reanchors = readJsonl(join(registryDir, "reanchors.jsonl"), "reanchors.jsonl", validateReanchorRecord);
  if (reanchors.ok === false) diagnostics.push(...reanchors.diagnostics);

  // #101: the production-cascade population lives in the manifest (one freeze, one place),
  // so the loader validates it with the rest of the ledger rather than the guard trusting it.
  const cascade = manifest.productionCascade === undefined ? { ok: true, value: { owner: "", reason: "", reviewTrigger: "", entries: [] } } : validateProductionCascade(manifest.productionCascade);
  if (cascade.ok === false) diagnostics.push(...cascade.diagnostics);
  const productionCascade = cascade.ok ? cascade.value : { entries: [] };

  /** @type {object[]} */
  const baselineRecords = [];
  /** @type {Map<string, object>} */
  const owner = new Map();
  /** Shards actually visited by the loop below; the completeness proof for "no first-N read". */
  const visitedShards = new Set();
  for (const shard of declared) {
    visitedShards.add(shard);
    const shardRead = readJsonl(join(registryDir, shard), shard, validateBaselineRecord);
    if (shardRead.ok === false) {
      diagnostics.push(...shardRead.diagnostics);
      continue;
    }
    for (const record of shardRead.records) {
      const duplicate = duplicateClassification(owner, record.identity, record.where);
      if (duplicate !== undefined) {
        diagnostics.push(duplicate);
        continue;
      }
      owner.set(record.identity, record);
      baselineRecords.push(record);
    }
  }

  // Structural completeness: a declared shard that the loop never reached is a *blind spot*,
  // not a saving. Without this the diff would silently drop the debt that lives in the
  // unvisited shard and call the ledger clean (measured: a truncated loop passed all 43
  // guards). A shard already named by its own read error is not reported twice.
  const namedShards = new Set();
  for (const item of diagnostics) {
    if (typeof item.shard === "string") namedShards.add(item.shard);
    if (typeof item.label === "string" && item.label.startsWith("baseline/")) namedShards.add(item.label);
  }
  for (const shard of declared) {
    if (visitedShards.has(shard) || namedShards.has(shard)) continue;
    diagnostics.push(
      diagnostic("REGISTRY_SHARD_UNREAD", `declared shard was never visited by the loader: ${shard}`, {
        shard,
        declared: [...declared].sort(),
        visited: [...visitedShards].sort(),
        hint: "every declared shard must be read; a first-N loop hides the debt of the shards it skips",
      }),
    );
  }

  const contract = manifestContract.ok ? manifestContract.entries : [];
  const exceptions = manifestExceptions.ok ? manifestExceptions.entries : [];

  // Cross-classification duplicates: contract vs exception vs baseline.
  /** @type {Map<string, { where: string }>} */
  const classified = new Map();
  for (const entry of contract) {
    const duplicate = duplicateClassification(classified, entry.identity, `public-contract.json`);
    if (duplicate !== undefined) diagnostics.push(duplicate);
    else classified.set(entry.identity, { where: "public-contract.json" });
  }
  for (const entry of exceptions) {
    const duplicate = duplicateClassification(classified, entry.identity, "exceptions.json");
    if (duplicate !== undefined) diagnostics.push(duplicate);
    else classified.set(entry.identity, { where: "exceptions.json" });
  }
  for (const record of baselineRecords) {
    const duplicate = duplicateClassification(classified, record.identity, record.where);
    if (duplicate !== undefined) diagnostics.push(duplicate);
    else classified.set(record.identity, { where: record.where });
  }
  for (const entry of productionCascade.entries) {
    const duplicate = duplicateClassification(classified, entry.identity, "manifest.productionCascade");
    if (duplicate !== undefined) diagnostics.push(duplicate);
    else classified.set(entry.identity, { where: "manifest.productionCascade" });
  }

  baselineRecords.sort((left, right) => (left.identity === right.identity ? 0 : left.identity < right.identity ? -1 : 1));
  const reanchorRecords = reanchors.ok ? reanchors.records : [];
  const valid = diagnostics.length === 0;
  return {
    ok: valid,
    manifest,
    contract: contract.sort((left, right) => (left.identity < right.identity ? -1 : 1)),
    exceptions,
    baseline: baselineRecords,
    reanchors: reanchorRecords,
    productionCascade,
    shards: { declared: [...declared].sort(), visited: [...visitedShards].sort() },
    diagnostics,
  };
}
