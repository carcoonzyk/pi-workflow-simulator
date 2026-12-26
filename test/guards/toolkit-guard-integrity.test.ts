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
  // 钉的是「pi-ts-toolkit 模板产出的那份字节」，不是「本仓历史上恰好落地的那份」：
  // 0.3.0 的 retrofit 对该文件是无条件恢复（模板拥有其字节），因此钉子必须等于模板渲染
  // 的 sha256 —— 实测 sha256(pi-ts-toolkit/template/test/toolkit-guard.test.ts) = 032e39fd…。
  assert.equal(actual, "032e39fd254286f77efde97807db70e9de505bbd47b7409c3ec6c4395626e9a6");
  assert.equal(recorded, actual, "the manifest and project gate must measure the same immutable bytes");
});
