/**
 * Read-only agent-definition directory resolution (lane A2).
 *
 * Scope is fixed to `both` (pi-workflow-simulator#12): user and project
 * definitions are always consulted, never only one of them. Directory rules are
 * taken from upstream pi-subagents v0.82.0 discovery
 * (`resolveNearestProjectAgentDirs`, `discoverAgentsUncached`) so the simulated
 * preflight sees the same definitions the real run would:
 *
 * - user:    `$PI_AGENT_DIR/agents` (default `~/.pi/agent/agents`), then `~/.agents`
 * - project: `<nearest root>/.agents`, then `<nearest root>/.pi/agents`
 * - builtin: only when `PI_WORKFLOW_SIMULATOR_BUILTIN_AGENTS_DIR` is set explicitly
 *
 * The nearest root is the closest ancestor of `cwd` that contains a `.pi` or
 * `.agents` directory; the user's home is never treated as a project, matching
 * upstream's "~/.pi and ~/.agents are user configuration" rule. Upstream's
 * `subagents.projectRoot` setting is deliberately not read here: this lane has no
 * settings-file reader, so the nearest root always wins and the difference is
 * recorded rather than guessed at.
 */

import { readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import type { AgentSource } from "../vendor/pi-subagents/agent-names.ts";
import { compareText } from "./ordering.ts";

export const AGENT_DIRECTORY_STATES = ["absent", "empty", "candidates", "not-directory", "unreadable"] as const;
export type AgentDirectoryState = (typeof AGENT_DIRECTORY_STATES)[number];

/** `$PI_AGENT_DIR` (this ticket) with upstream's `PI_CODING_AGENT_DIR` as fallback. */
export const AGENT_DIR_ENV = "PI_AGENT_DIR";
export const UPSTREAM_AGENT_DIR_ENV = "PI_CODING_AGENT_DIR";
/** Explicit opt-in for the builtin agent set; unset means "never read pi-subagents". */
export const BUILTIN_AGENTS_DIR_ENV = "PI_WORKFLOW_SIMULATOR_BUILTIN_AGENTS_DIR";

export interface AgentDefinitionDirectory {
  readonly source: AgentSource;
  readonly path: string;
  readonly state: AgentDirectoryState;
  readonly candidateCount?: number;
  /** Same tie-break upstream uses when two directories of one source define a name. */
  readonly discoveryPriority: number;
}

export interface AgentDirectoryScan {
  readonly directory: AgentDefinitionDirectory;
  readonly files: readonly string[];
}

export interface AgentPathEnvironment {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly homeDir: string;
}

/** Resolves the user agent config directory: `$PI_AGENT_DIR` → `$PI_CODING_AGENT_DIR` → `~/<config>/agent`. */
export function agentConfigDir(input: AgentPathEnvironment): string {
  const configured = input.env[AGENT_DIR_ENV] ?? input.env[UPSTREAM_AGENT_DIR_ENV];
  if (configured !== undefined && configured !== "") return expandHome(configured, input.homeDir);
  return join(input.homeDir, ".pi", "agent");
}

/** Nearest project root for `cwd`, or null when there is none (home is never a project). */
export function findProjectRoot(cwd: string, homeDir: string): string | null {
  const home = resolve(homeDir);
  let current = resolve(cwd);
  for (;;) {
    if (current === home) return null;
    if (isDirectory(join(current, ".pi")) || isDirectory(join(current, ".agents"))) return current;
    const parent = dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

/** Every directory this scope consults, in upstream precedence order (later wins). */
export function resolveAgentDirectoryScans(cwd: string, input: AgentPathEnvironment): AgentDirectoryScan[] {
  const scans: AgentDirectoryScan[] = [];
  const push = (source: AgentSource, dir: string): void => {
    const { state, files } = scanAgentDefinitionDirectory(dir);
    const priority = scans.filter((scan) => scan.directory.source === source).length;
    scans.push({
      directory: {
        source,
        path: resolve(dir),
        state,
        ...(state === "candidates" ? { candidateCount: files.length } : {}),
        discoveryPriority: priority,
      },
      files,
    });
  };

  const builtin = input.env[BUILTIN_AGENTS_DIR_ENV];
  if (builtin !== undefined && builtin !== "") push("builtin", expandHome(builtin, input.homeDir));

  push("user", join(agentConfigDir(input), "agents"));
  push("user", join(input.homeDir, ".agents"));

  const projectRoot = findProjectRoot(cwd, input.homeDir);
  if (projectRoot !== null) {
    push("project", join(projectRoot, ".agents"));
    push("project", join(projectRoot, ".pi", "agents"));
  }
  return scans;
}

/** Recursive census of one definition directory; never throws, reports why instead. */
export function scanAgentDefinitionDirectory(dir: string): { state: AgentDirectoryState; files: string[] } {
  const root = resolve(dir);
  let rootStat;
  try {
    rootStat = statSync(root);
  } catch {
    return { state: "absent", files: [] };
  }
  if (!rootStat.isDirectory()) return { state: "not-directory", files: [] };

  const files: string[] = [];
  const visited = new Set<string>();
  let unreadable = false;
  const visit = (current: string): void => {
    if (visited.has(current)) return;
    visited.add(current);
    let entries;
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      unreadable = true;
      return;
    }
    for (const entry of entries.sort((left, right) => compareText(left.name, right.name))) {
      const filePath = join(current, entry.name);
      let isDirectoryEntry = entry.isDirectory();
      if (entry.isSymbolicLink()) {
        try {
          isDirectoryEntry = statSync(filePath).isDirectory();
        } catch {
          isDirectoryEntry = false;
        }
      }
      if (isDirectoryEntry) visit(filePath);
      else if (isAgentDefinitionFile(filePath)) files.push(filePath);
    }
  };
  visit(root);
  if (unreadable) return { state: "unreadable", files: files.sort(compareText) };
  return { state: files.length > 0 ? "candidates" : "empty", files: files.sort(compareText) };
}

/** True for `*.md` definition files; chains and legacy skill paths are not agents. */
export function isAgentDefinitionFile(filePath: string): boolean {
  return filePath.endsWith(".md") && !filePath.endsWith(".chain.md") && !isLegacyAgentSkillPath(filePath);
}

function isLegacyAgentSkillPath(filePath: string): boolean {
  const parts = filePath.split(sep).filter(Boolean).map((part) => part.toLowerCase());
  return parts.some((part, index) => part === ".agents" && parts[index + 1] === "skills");
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function expandHome(value: string, homeDir: string): string {
  if (value === "~") return homeDir;
  if (value.startsWith("~/") || value.startsWith("~\\")) return join(homeDir, value.slice(2));
  return resolve(value);
}

export function defaultAgentPathEnvironment(): AgentPathEnvironment {
  return { env: process.env, homeDir: homedir() };
}
