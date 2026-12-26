import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const RELEASE_DIR = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(RELEASE_DIR, "..", "..");
export const TMP_ROOT = "/mnt/tmp/wfsim-release-tests";
export const SOURCE_DATE = "2025-01-02T03:04:05+00:00";

export function cli(name, args, options = {}) {
  return spawnSync(process.execPath, [join(RELEASE_DIR, name), ...args], {
    encoding: "utf8",
    timeout: 120_000,
    ...options,
  });
}

export function git(cwd, args, options = {}) {
  const result = spawnSync("git", ["-C", cwd, ...args], {
    encoding: "utf8",
    timeout: 60_000,
    ...options,
  });
  return result;
}

export function gitOk(cwd, args, options = {}) {
  const result = git(cwd, args, options);
  if (result.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed in ${cwd}: ${result.stderr ?? ""}`);
  }
  return (result.stdout ?? "").trim();
}

export function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

export function tempDir(prefix) {
  mkdirSync(TMP_ROOT, { recursive: true });
  return mkdtempSync(join(TMP_ROOT, `${prefix}-`));
}

export function cleanup(...dirs) {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
}

function write(cwd, path, content) {
  mkdirSync(dirname(join(cwd, path)), { recursive: true });
  writeFileSync(join(cwd, path), content);
}

export function makeSourceRepo() {
  const dir = tempDir("source");
  gitOk(dir, ["init", "-q", "-b", "main"]);
  const targetPath = "scenarios/catalog/round-loop-gating/targets/p5-w5-loop.js";
  const packPath = "scenarios/catalog/round-loop-gating/loop.pack.json";
  const witnessPath =
    "scenarios/catalog/round-loop-gating/witnesses/loop-mut-clean-pass.scenario.json";
  const teethPath = "scenarios/catalog/round-loop-gating/teeth/loop-mut-clean-pass.json";
  const provenancePath = "scenarios/catalog/round-loop-gating/provenance/loop.json";
  const oldSha = "a".repeat(64);
  write(
    dir,
    ".gitignore",
    `node_modules/\ndist/\n\n# Draft atomic fragments\nscenarios/drafts/**/*.scenario.json.*.tmp\n`,
  );
  write(dir, "LICENSE", "MIT License\n\nCopyright (c) 2026 carcoonzyk\n");
  write(
    dir,
    "config/export-surface/exceptions.json",
    `${JSON.stringify({ schemaVersion: 1, entries: [{ owner: "carcoonzyk", reason: "/absolute/project/private" }] }, null, 2)}\n`,
  );
  write(
    dir,
    "README.md",
    [
      "# Fixture",
      "",
      "Home: /absolute/project/Workspace/demo",
      "Issue link: https://example.com/pi-workflow-simulator/issues/120",
      "Frozen issue reference: pi-workflow-simulator#37",
      `Catalog id: round-loop-gating/loop`,
      "",
    ].join("\n"),
  );
  write(dir, "scripts/release/build-public-tree.mjs", "// never public\n");
  write(dir, "scenarios/drafts/draft.scenario.json", "{}\n");
  write(dir, "scenarios/candidates/candidate.scenario.json", "{}\n");
  write(dir, targetPath, `export const repo = "/absolute/project/Workspace/demo";\n`);
  write(
    dir,
    packPath,
    `${JSON.stringify(
      {
        contractVersion: 2,
        target: { path: targetPath, sha256: oldSha },
        meta: { family: "round-loop-gating", carrier: "loop" },
        cases: [{ name: "clean-pass" }],
      },
      null,
      2,
    )}\n`,
  );
  write(
    dir,
    witnessPath,
    `${JSON.stringify(
      {
        contractVersion: 2,
        target: { path: targetPath, sha256: oldSha },
        meta: { family: "round-loop-gating", name: "loop-mut-clean-pass" },
      },
      null,
      2,
    )}\n`,
  );
  write(
    dir,
    teethPath,
    `${JSON.stringify(
      {
        reference: "round-loop-gating/loop-mut-clean-pass",
        caseName: null,
        witnessPath,
        witnessSha256: oldSha,
        verdict: "VIOLATION",
      },
      null,
      2,
    )}\n`,
  );
  write(
    dir,
    provenancePath,
    `${JSON.stringify(
      {
        provenanceVersion: 1,
        carrier: "loop",
        documents: [packPath],
        target: { path: targetPath, sha256: oldSha },
        authoring: { sha256: oldSha, recordedBy: "ts-module", recoverable: true, evidence: "demo" },
      },
      null,
      2,
    )}\n`,
  );
  write(
    dir,
    "scenarios/catalog/catalog.index.json",
    `${JSON.stringify({ indexVersion: 1, contractVersion: 2, scenarios: [] }, null, 2)}\n`,
  );
  write(dir, "test/scenario/late-r14-legs.ts", "export const name = 'aether-late-r14-legs';\n");
  write(dir, "test/scenario/late-r14-legs.test.ts", "import './late-r14-legs.ts';\n");
  gitOk(dir, ["add", "-A", "-f"]);
  const env = {
    ...process.env,
    GIT_AUTHOR_NAME: "fixture",
    GIT_AUTHOR_EMAIL: "fixture@example.com",
    GIT_COMMITTER_NAME: "fixture",
    GIT_COMMITTER_EMAIL: "fixture@example.com",
    GIT_AUTHOR_DATE: SOURCE_DATE,
    GIT_COMMITTER_DATE: SOURCE_DATE,
  };
  gitOk(dir, ["commit", "-q", "-m", "fixture source"], { env });
  return { dir, targetPath, packPath, witnessPath, teethPath, provenancePath };
}

export function readText(cwd, path) {
  return readFileSync(join(cwd, path), "utf8");
}

export function readJson(cwd, path) {
  return JSON.parse(readText(cwd, path));
}

export function commitEnv(cwd, message) {
  return {
    ...process.env,
    GIT_AUTHOR_NAME: "Fixture Author",
    GIT_AUTHOR_EMAIL: "author@example.com",
    GIT_COMMITTER_NAME: "Fixture Author",
    GIT_COMMITTER_EMAIL: "author@example.com",
    GIT_AUTHOR_DATE: "2025-02-03T04:05:06+00:00",
    GIT_COMMITTER_DATE: "2025-02-03T04:05:06+00:00",
    ...(cwd === undefined ? {} : {}),
    ...(message === undefined ? {} : {}),
  };
}
