import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

/**
 * The toolkit owns this file's bytes, but its template project does not share
 * this repository's noUncheckedIndexedAccess setting. Keep it out of that
 * compiler without making a local edit, and gate the immutable bytes here too.
 */
test("the mandatory toolkit guard remains byte-identical in the project gate", () => {
  const bytes = readFileSync(new URL("../toolkit-guard.test.ts", import.meta.url));
  const manifest = JSON.parse(readFileSync(new URL("../../.pi-ts-toolkit-manifest.json", import.meta.url), "utf8")) as {
    files: readonly { path: string; hash: string }[];
  };
  const recorded = manifest.files.find((file) => file.path === "test/toolkit-guard.test.ts")?.hash;
  const actual = createHash("sha256").update(bytes).digest("hex");
  assert.equal(actual, "162e6246c639ce2810073b1a934578a3c0026ca5c0f853ad6cf881390a4eaaa6");
  assert.equal(recorded, actual, "the manifest and project gate must measure the same immutable bytes");
});
