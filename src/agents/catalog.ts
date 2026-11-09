/**
 * Read-only agent catalog for the simulated preflight (lane A2, pi-workflow-simulator#12).
 *
 * The catalog answers exactly one question: given an explicit cwd and this
 * process' environment, which agent names can a workflow child launch, and which
 * parsed definitions back those names? It never launches, never writes, and never
 * reads pi-subagents' own `agents/` directory unless
 * `PI_WORKFLOW_SIMULATOR_BUILTIN_AGENTS_DIR` says so.
 *
 * Two behaviours are deliberately stricter than upstream discovery, both in the
 * safe direction (they can only remove a name, never invent one):
 *
 * 1. a definition file that cannot be parsed becomes a diagnostic instead of
 *    being skipped silently (upstream agents.ts:2170 `continue`s);
 * 2. an unsupported construct (a `package:` scoped definition, whose runtime name
 *    upstream rewrites to `<package>.<name>`) is a diagnostic, not a guess.
 *
 * Diagnostics are not decoration: `assertAgentCatalogUsable` refuses a catalog
 * with any, and the same records are fed to `findBlockingAgentDiagnostic` so a
 * broken user definition blocks a name that a builtin would otherwise satisfy —
 * which is what the real run does.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { AGENT_SCOPE } from "../contracts/preflight.ts";
import type { AgentScope } from "../contracts/preflight.ts";
import type {
  AgentConfig,
  AgentDiscoveryDiagnostic,
  AgentSource,
} from "../vendor/pi-subagents/agent-names.ts";
import { normalizeAgentAliases } from "../vendor/pi-subagents/agent-names.ts";
import {
  defaultAgentPathEnvironment,
  resolveAgentDirectoryScans,
  type AgentDefinitionDirectory,
  type AgentPathEnvironment,
} from "./directories.ts";
import { agentsDigest } from "./digest.ts";
import { AgentDefinitionFileError, frontmatterList, parseAgentFrontmatter } from "./frontmatter.ts";
import { compareText } from "./ordering.ts";
import { resolveMaxSubagentSpawnsPerRun } from "./spawn-budget.ts";

/** One parsed definition. `name` is the launch name; `localName` the frontmatter name. */
export interface AgentDefinition {
  readonly name: string;
  readonly localName: string;
  readonly aliases: readonly string[];
  readonly description: string;
  readonly source: AgentSource;
  readonly scope: AgentScope;
  readonly path: string;
  readonly disabled: boolean;
  readonly discoveryPriority: number;
}

/** A definition file that could not become an agent, with the reason and its origin. */
export interface AgentCatalogDiagnostic {
  readonly source: AgentSource;
  readonly path: string;
  readonly error: string;
  readonly name?: string;
  readonly discoveryPriority: number;
}

export interface AgentCatalog {
  /** Explicit context cwd; never an implicit shell cwd (construction plan section 5/A2). */
  readonly cwd: string;
  readonly scope: AgentScope;
  /** Every merged definition, disabled included; this is the digest input. */
  readonly definitions: readonly AgentDefinition[];
  /** Launchable definitions: disabled ones removed, exactly like upstream discovery. */
  readonly agents: readonly AgentDefinition[];
  readonly disabledAgents: readonly string[];
  readonly diagnostics: readonly AgentCatalogDiagnostic[];
  readonly directories: readonly AgentDefinitionDirectory[];
  readonly digest: string;
  readonly maxSubagentSpawnsPerRun: number;
  /** False when any definition file failed to parse; a preflight must not start. */
  readonly ok: boolean;
}

export interface DiscoverAgentCatalogOptions extends Partial<AgentPathEnvironment> {
  /** Required: an implicit cwd would make a report unreproducible. */
  readonly cwd: string;
}

export class AgentCatalogError extends Error {
  readonly diagnostics: readonly AgentCatalogDiagnostic[];
  constructor(message: string, diagnostics: readonly AgentCatalogDiagnostic[]) {
    super(message);
    this.name = "AgentCatalogError";
    this.diagnostics = diagnostics;
  }
}

/**
 * Discovers, parses and merges agent definitions for `cwd` with scope `both`.
 *
 * Precedence is upstream's merge order (builtin → user → project, later wins by
 * runtime name), so a user definition shadows the builtin of the same name instead
 * of becoming an ambiguity.
 */
export function discoverAgentCatalog(options: DiscoverAgentCatalogOptions): AgentCatalog {
  const cwd = resolve(options.cwd);
  const defaults = defaultAgentPathEnvironment();
  const paths: AgentPathEnvironment = {
    env: options.env ?? defaults.env,
    homeDir: options.homeDir ?? defaults.homeDir,
  };

  const scans = resolveAgentDirectoryScans(cwd, paths);
  const definitions: AgentDefinition[] = [];
  const diagnostics: AgentCatalogDiagnostic[] = [];
  for (const scan of scans) {
    for (const file of scan.files) {
      const result = readAgentDefinitionFile(
        file,
        scan.directory.source,
        AGENT_SCOPE,
        scan.directory.discoveryPriority,
      );
      if (result.definition !== undefined) definitions.push(result.definition);
      if (result.diagnostic !== undefined) diagnostics.push(result.diagnostic);
    }
  }

  const merged = mergeDefinitions(definitions);
  const orderedDiagnostics = [...diagnostics].sort(
    (left, right) => compareText(left.path, right.path) || compareText(left.error, right.error),
  );
  return {
    cwd,
    scope: AGENT_SCOPE,
    definitions: merged,
    agents: merged.filter((definition) => !definition.disabled),
    disabledAgents: merged.filter((definition) => definition.disabled).map((definition) => definition.name),
    diagnostics: orderedDiagnostics,
    directories: scans.map((scan) => scan.directory),
    digest: agentsDigest(merged),
    maxSubagentSpawnsPerRun: resolveMaxSubagentSpawnsPerRun({ env: paths.env }),
    ok: orderedDiagnostics.length === 0,
  };
}

/** Every diagnostic in one throwing gate; a preflight that ignores it cannot start. */
export function assertAgentCatalogUsable(catalog: AgentCatalog): void {
  if (catalog.diagnostics.length === 0) return;
  const lines = catalog.diagnostics.map((diagnostic) => `- ${diagnostic.path}: ${diagnostic.error}`);
  throw new AgentCatalogError(`agent catalog is not usable:\n${lines.join("\n")}`, catalog.diagnostics);
}

/** Projects definitions onto the minimal config shape the vendored resolver reads. */
export function agentConfigsOf(definitions: readonly AgentDefinition[]): AgentConfig[] {
  return definitions.map((definition) => ({
    name: definition.name,
    localName: definition.localName,
    description: definition.description,
    aliases: [...definition.aliases],
    source: definition.source,
    discoveryPriority: definition.discoveryPriority,
  }));
}

/** Diagnostic records in the shape upstream `findBlockingAgentDiagnostic` expects. */
export function discoveryDiagnosticsOf(catalog: AgentCatalog): AgentDiscoveryDiagnostic[] {
  return catalog.diagnostics.map((diagnostic) => ({
    source: diagnostic.source,
    filePath: diagnostic.path,
    error: diagnostic.error,
    ...(diagnostic.name === undefined ? {} : { name: diagnostic.name }),
    discoveryPriority: diagnostic.discoveryPriority,
  }));
}

function readAgentDefinitionFile(
  filePath: string,
  source: AgentSource,
  scope: AgentScope,
  discoveryPriority: number,
): { definition?: AgentDefinition; diagnostic?: AgentCatalogDiagnostic } {
  const diagnostic = (error: string, name?: string): { diagnostic: AgentCatalogDiagnostic } => ({
    diagnostic: { source, path: filePath, error, discoveryPriority, ...(name === undefined ? {} : { name }) },
  });

  let content: string;
  try {
    content = readFileSync(filePath, "utf8");
  } catch (error) {
    return diagnostic(`unreadable definition file: ${errorMessage(error)}`);
  }

  let parsed;
  try {
    parsed = parseAgentFrontmatter(content, filePath);
  } catch (error) {
    if (error instanceof AgentDefinitionFileError) return diagnostic(error.message);
    throw error;
  }

  const fields = parsed.fields;
  const localName = (fields["name"] ?? "").trim();
  if (localName === "") return diagnostic("missing required frontmatter field 'name'");
  const description = (fields["description"] ?? "").trim();
  if (description === "") return diagnostic("missing required frontmatter field 'description'", localName);

  const packageValue = (fields["package"] ?? "").trim();
  if (packageValue !== "" && packageValue !== "false") {
    return diagnostic(
      `agent '${localName}' declares 'package: ${packageValue}'; package-scoped runtime names are not modelled by this catalog`,
      localName,
    );
  }

  const disabledField = readDisabledFlag(fields, localName);
  if (typeof disabledField === "string") return diagnostic(disabledField, localName);

  return {
    definition: {
      name: localName,
      localName,
      aliases: normalizeAgentAliases(frontmatterList(fields["aliases"] ?? fields["alias"]), localName) ?? [],
      description,
      source,
      scope,
      path: filePath,
      disabled: disabledField,
      discoveryPriority,
    },
  };
}

/** `disabled: true` / `disable: true`; returns the boolean or a diagnostic message. */
function readDisabledFlag(fields: Readonly<Record<string, string>>, name: string): boolean | string {
  for (const key of ["disabled", "disable"]) {
    const raw = fields[key];
    if (raw === undefined) continue;
    const value = raw.trim().toLowerCase();
    if (value === "true") return true;
    if (value === "false" || value === "") return false;
    return `agent '${name}' has invalid '${key}' frontmatter; expected true or false`;
  }
  return false;
}

/** Builtin → user → project, later definition wins by name (upstream merge order). */
function mergeDefinitions(definitions: readonly AgentDefinition[]): AgentDefinition[] {
  const byName = new Map<string, AgentDefinition>();
  for (const definition of definitions) byName.set(definition.name, definition);
  return [...byName.values()].sort((left, right) => compareText(left.name, right.name));
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
