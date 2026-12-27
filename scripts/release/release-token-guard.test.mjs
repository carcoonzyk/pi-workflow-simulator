import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { INTERNAL_TOKENS } from "./lib/internal-token.mjs";
import { cleanup, cli, gitOk, makeSourceRepo, tempDir } from "./test-helpers.mjs";

const RELEASE_DIR = dirname(fileURLToPath(import.meta.url));

function write(cwd, path, content) {
  mkdirSync(dirname(join(cwd, path)), { recursive: true });
  writeFileSync(join(cwd, path), content);
}

function commitFixture(cwd, message) {
  gitOk(cwd, ["add", "-A", "-f"]);
  gitOk(cwd, ["commit", "-q", "-m", message], {
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "fixture",
      GIT_AUTHOR_EMAIL: "fixture@example.com",
      GIT_COMMITTER_NAME: "fixture",
      GIT_COMMITTER_EMAIL: "fixture@example.com",
      GIT_AUTHOR_DATE: "2025-01-02T03:04:05+00:00",
      GIT_COMMITTER_DATE: "2025-01-02T03:04:05+00:00",
    },
  });
}

function addScenario(source, { family, name, title, targetPath }) {
  const target = targetPath ?? `scenarios/catalog/${family}/targets/plain.js`;
  write(source.dir, target, "export const fixture = true;\n");
  write(
    source.dir,
    `scenarios/catalog/${family}/${name}.scenario.json`,
    `${JSON.stringify(
      {
        contractVersion: 2,
        target: { path: target, sha256: "b".repeat(64) },
        meta: { family, name, ...(title === undefined ? {} : { title }) },
        results: [],
        checks: [],
        expect: { verdict: "PASS" },
      },
      null,
      2,
    )}\n`,
  );
}

test("build-public-tree: a structured internal token refuses the build before writing the tree", () => {
  const source = makeSourceRepo();
  const out = join(tempDir("token-structured"), "repo");
  try {
    addScenario(source, { family: "clean-family", name: "aether-leak" });
    commitFixture(source.dir, "leaky meta.name");
    const result = cli("build-public-tree.mjs", ["--ref", "HEAD", "--out", out], { cwd: source.dir });
    assert.notEqual(result.status, 0, "a structured internal token must refuse the build fail-closed");
    const combined = `${result.stdout}${result.stderr}`;
    assert.match(combined, /internal-token-leak/, "the refusal must use the named internal-token-leak code");
    assert.match(combined, /meta\.name/, "the refusal detail must name the leaking field");
    assert.match(combined, /aether-leak/, "the refusal detail must name the leaking value");
    assert.equal(existsSync(out), false, "a refused build must not write the public tree");
  } finally {
    cleanup(source.dir, out.replace(/\/repo$/, ""));
  }
});

test("build-public-tree: an internal token in any public path segment refuses the build", () => {
  const source = makeSourceRepo();
  const out = join(tempDir("token-path"), "repo");
  try {
    write(source.dir, "docs/aether-field-notes.md", "# field notes\n");
    commitFixture(source.dir, "leaky path segment");
    const result = cli("build-public-tree.mjs", ["--ref", "HEAD", "--out", out], { cwd: source.dir });
    assert.notEqual(result.status, 0, "a token in a public path segment must refuse the build");
    const combined = `${result.stdout}${result.stderr}`;
    assert.match(combined, /internal-token-leak/, "the refusal must use the named internal-token-leak code");
    assert.match(combined, /docs\/aether-field-notes\.md/, "the refusal detail must name the leaking path");
    assert.equal(existsSync(out), false, "a refused build must not write the public tree");
  } finally {
    cleanup(source.dir, out.replace(/\/repo$/, ""));
  }
});

test("build-public-tree: prose meta.title is outside the structured token guard", () => {
  const source = makeSourceRepo();
  const out = join(tempDir("token-prose"), "repo");
  try {
    addScenario(source, { family: "clean-family", name: "clean-case", title: "pi-bookmark prose title" });
    commitFixture(source.dir, "prose title");
    const result = cli("build-public-tree.mjs", ["--ref", "HEAD", "--out", out, "--json"], { cwd: source.dir });
    assert.equal(result.status, 0, `prose token must not trip the structured guard: ${result.stdout}${result.stderr}`);
    const built = JSON.parse(result.stdout);
    assert.equal(built.files > 0, true);
    const published = JSON.parse(
      readFileSync(join(out, "scenarios/catalog/clean-family/clean-case.scenario.json"), "utf8"),
    );
    assert.equal(published.meta.title, "pi-bookmark prose title", "prose title is preserved for #125");
  } finally {
    cleanup(source.dir, out.replace(/\/repo$/, ""));
  }
});

test("internal-token wiring census: the token list and every production consumer are enumerated", () => {
  assert.deepEqual([...INTERNAL_TOKENS], ["aether", "livingmemory", "pi-bookmark", "pi-inject"]);
  const production = [];
  const visit = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (entry.name.endsWith(".mjs") && !entry.name.endsWith(".test.mjs") && entry.name !== "test-helpers.mjs") {
        production.push(path);
      }
    }
  };
  visit(RELEASE_DIR);
  const self = join(RELEASE_DIR, "lib", "internal-token.mjs");
  const actual = production
    .filter((path) => path !== self && readFileSync(path, "utf8").includes("internal-token.mjs"))
    .map((path) => path.slice(RELEASE_DIR.length + 1).split("\\").join("/"))
    .sort();
  assert.deepEqual(
    actual,
    ["lib/public-tree.mjs", "scan-public-tree.mjs"],
    "internal-token.mjs consumers must match the declared census",
  );
  assert.equal(production.includes(self), true, "the internal-token module itself must be present in the release tooling");
});
