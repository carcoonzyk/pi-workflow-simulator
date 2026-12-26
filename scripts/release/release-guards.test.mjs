import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, cli, gitOk, tempDir } from "./test-helpers.mjs";

function write(cwd, path, content) {
  mkdirSync(join(cwd, path, ".."), { recursive: true });
  writeFileSync(join(cwd, path), content);
}

function commit(cwd, message, author = "Fixture Author", email = "fixture@example.com") {
  gitOk(cwd, ["add", "-A", "-f"]);
  gitOk(cwd, ["commit", "-q", "-m", message], {
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: author,
      GIT_AUTHOR_EMAIL: email,
      GIT_COMMITTER_NAME: author,
      GIT_COMMITTER_EMAIL: email,
    },
  });
  return gitOk(cwd, ["rev-parse", "HEAD"]);
}

function makeCommitRepo() {
  const dir = tempDir("sync");
  gitOk(dir, ["init", "-q", "-b", "main"]);
  write(dir, "README.md", "# release\n");
  commit(dir, "Initial public release", "carcoonzyk", "carcoonzyk@users.noreply.github.com");
  return dir;
}

test("scan-public-tree: whitelist passes, named guards fail on each violation", () => {
  const root = tempDir("scan");
  try {
    write(root, ".gitignore", "node_modules/\nscenarios/drafts/\nscripts/release/\n");
    write(root, "LICENSE", "Copyright (c) 2026 carcoonzyk\n");
    write(root, "config/export-surface/manifest.json", '{"owner":"carcoonzyk"}\n');
    write(root, "README.md", "# Clean\n");
    const clean = cli("scan-public-tree.mjs", ["--root", root, "--json"]);
    assert.equal(clean.status, 0, `${clean.stdout}${clean.stderr}`);
    assert.equal(JSON.parse(clean.stdout).issues.length, 0);

    write(root, "README.md", "contact me at /absolute/project or example.com\n");
    const sensitive = cli("scan-public-tree.mjs", ["--root", root, "--json"]);
    assert.equal(sensitive.status, 1);
    const sensitiveReport = JSON.parse(sensitive.stdout);
    assert.ok(sensitiveReport.issues.some((issue) => issue.code === "sensitive-token" && issue.path === "README.md"));

    write(root, "README.md", "see scripts/release/build-public-tree.mjs\n");
    const referenced = cli("scan-public-tree.mjs", ["--root", root, "--json"]);
    assert.equal(referenced.status, 1);
    assert.ok(JSON.parse(referenced.stdout).issues.some((issue) => issue.code === "release-script-referenced"));

    write(root, "scripts/release/build-public-tree.mjs", "// leaked\n");
    const present = cli("scan-public-tree.mjs", ["--root", root, "--json"]);
    assert.equal(present.status, 1);
    assert.ok(JSON.parse(present.stdout).issues.some((issue) => issue.code === "release-script-present"));

    write(root, "README.md", "internal project livingmemory appears here\n");
    const internal = cli("scan-public-tree.mjs", ["--root", root, "--json", "--include-internal-tokens"]);
    assert.equal(internal.status, 1);
    assert.ok(JSON.parse(internal.stdout).issues.some((issue) => issue.code === "internal-token"));
  } finally {
    cleanup(root);
  }
});

test("sync-mirror: fast-forward push works and never rewrites history", () => {
  const local = makeCommitRepo();
  const remote = tempDir("remote");
  try {
    gitOk(remote, ["init", "-q", "--bare"]);
    const first = cli("sync-mirror.mjs", ["--repo", local, "--remote", remote, "--branch", "main"]);
    assert.equal(first.status, 0, `${first.stdout}${first.stderr}`);
    assert.equal(gitOk(remote, ["rev-parse", "main"]), gitOk(local, ["rev-parse", "HEAD"]));

    write(local, "README.md", "# release v2\n");
    const next = commit(local, "Second release content", "carcoonzyk", "carcoonzyk@users.noreply.github.com");
    const second = cli("sync-mirror.mjs", ["--repo", local, "--remote", remote, "--branch", "main"]);
    assert.equal(second.status, 0, `${second.stdout}${second.stderr}`);
    assert.equal(gitOk(remote, ["rev-parse", "main"]), next);
  } finally {
    cleanup(local, remote);
  }
});

test("sync-mirror: a remote-only commit is refused with or without --force-with-lease", () => {
  const local = makeCommitRepo();
  const remote = tempDir("remote");
  const clone = tempDir("clone");
  try {
    gitOk(remote, ["init", "-q", "--bare"]);
    gitOk(local, ["remote", "add", "origin", remote]);
    gitOk(local, ["push", "-q", "origin", "main"]);
    gitOk(clone, ["clone", "-q", remote, "."]);
    write(clone, "README.md", "# external contribution\n");
    const external = commit(clone, "External PR merge", "External Person", "external@example.com");
    gitOk(clone, ["push", "-q", "origin", "main"]);

    const guarded = cli("sync-mirror.mjs", ["--repo", local, "--remote", remote, "--branch", "main"]);
    assert.equal(guarded.status, 1);
    assert.match(`${guarded.stdout}${guarded.stderr}`, /remote-has-unique-commits/);

    const forced = cli("sync-mirror.mjs", [
      "--repo",
      local,
      "--remote",
      remote,
      "--branch",
      "main",
      "--force-with-lease",
    ]);
    assert.equal(forced.status, 1, "an external unique commit is never force-pushed away");
    assert.match(`${forced.stdout}${forced.stderr}`, /remote-has-unique-commits/);
    assert.equal(gitOk(remote, ["rev-parse", "main"]), external);
  } finally {
    cleanup(local, remote, clone);
  }
});

test("sync-mirror: a regenerated release commit needs explicit --force-with-lease", () => {
  const local = makeCommitRepo();
  const remote = tempDir("remote");
  try {
    gitOk(remote, ["init", "-q", "--bare"]);
    gitOk(local, ["remote", "add", "origin", remote]);
    gitOk(local, ["push", "-q", "origin", "main"]);
    const oldRemote = gitOk(remote, ["rev-parse", "main"]);

    gitOk(local, ["checkout", "--orphan", "regenerated"]);
    write(local, "README.md", "# rebuilt release\n");
    const newHead = commit(local, "Initial public release", "carcoonzyk", "carcoonzyk@users.noreply.github.com");
    gitOk(local, ["branch", "-M", "main"]);

    const refused = cli("sync-mirror.mjs", ["--repo", local, "--remote", remote, "--branch", "main"]);
    assert.equal(refused.status, 1);
    assert.match(`${refused.stdout}${refused.stderr}`, /force-push-refused/);
    assert.equal(gitOk(remote, ["rev-parse", "main"]), oldRemote);

    const allowed = cli("sync-mirror.mjs", [
      "--repo",
      local,
      "--remote",
      remote,
      "--branch",
      "main",
      "--force-with-lease",
    ]);
    assert.equal(allowed.status, 0, `${allowed.stdout}${allowed.stderr}`);
    assert.equal(gitOk(remote, ["rev-parse", "main"]), newHead);
  } finally {
    cleanup(local, remote);
  }
});
