import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/**
 * Agent fixtures live under /mnt/tmp (the design forbids /tmp). Every fixture is
 * its own home directory, so discovery never sees the real ~/.pi or ~/.agents:
 * a test that accidentally depended on the developer's agents would fail here
 * instead of passing for the wrong reason.
 */
const TMP_BASE = "/mnt/tmp";

export type FrontmatterField = readonly [key: string, value: string];

export interface AgentFixtureOptions {
  /** Create <root>/work/project/.pi/agents and put cwd in its sub/ directory. */
  readonly project?: boolean;
  /** Create <root>/.pi/agent/agents (default true). */
  readonly userAgentsDir?: boolean;
}

export interface AgentFixture {
  readonly root: string;
  readonly homeDir: string;
  readonly cwd: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly userAgentsDir: string;
  readonly projectAgentsDir: string;
  writeUserAgent(fileName: string, fields: readonly FrontmatterField[], body?: string): string;
  writeProjectAgent(fileName: string, fields: readonly FrontmatterField[], body?: string): string;
  writeFile(absoluteDir: string, fileName: string, content: string): string;
  dispose(): void;
}

/** Renders an agent definition file; multi-line values become indented block values. */
export function renderAgentFile(fields: readonly FrontmatterField[], body = "Agent body.\n"): string {
  const rendered = fields.map(([key, value]) => {
    if (!value.includes("\n")) return `${key}: ${value}`;
    return [`${key}:`, ...value.split("\n").map((line) => `  ${line}`)].join("\n");
  });
  return `---\n${rendered.join("\n")}\n---\n\n${body}`;
}

export function makeAgentFixture(options: AgentFixtureOptions = {}): AgentFixture {
  const root = mkdtempSync(join(TMP_BASE, "pws-agents-"));
  const userAgentsDir = join(root, ".pi", "agent", "agents");
  if (options.userAgentsDir !== false) mkdirSync(userAgentsDir, { recursive: true });
  const projectAgentsDir = join(root, "work", "project", ".pi", "agents");
  const cwd = options.project === true ? join(root, "work", "project", "sub") : join(root, "work");
  mkdirSync(cwd, { recursive: true });
  if (options.project === true) mkdirSync(projectAgentsDir, { recursive: true });

  const write = (absoluteDir: string, fileName: string, content: string): string => {
    const path = join(absoluteDir, fileName);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
    return path;
  };

  return {
    root,
    homeDir: root,
    cwd,
    env: {},
    userAgentsDir,
    projectAgentsDir,
    writeUserAgent(fileName, fields, body) {
      return write(userAgentsDir, fileName, renderAgentFile(fields, body));
    },
    writeProjectAgent(fileName, fields, body) {
      mkdirSync(projectAgentsDir, { recursive: true });
      return write(projectAgentsDir, fileName, renderAgentFile(fields, body));
    },
    writeFile: write,
    dispose() {
      rmSync(root, { recursive: true, force: true });
    },
  };
}
