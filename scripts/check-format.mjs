#!/usr/bin/env node
/**
 * Format/lint the toolkit-owned configuration and scripts.
 * The simulator's authored runtime and tests keep their existing native-TS
 * style; scenarios and vendored sources are byte-sensitive execution inputs.
 * The mandatory toolkit guard is excluded here and kept byte-identical by
 * ts_extension retrofit/verify, rather than reformatted by this check.
 */
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";

const files = [
  "package.json",
  "biome.json",
  "knip.json",
  "tsconfig.build.json",
  ".github/workflows/ci.yml",
  "scripts/check-md-links.mjs",
];

const require = createRequire(import.meta.url);
const biome = require.resolve("@biomejs/biome/bin/biome");
const result = spawnSync(biome, ["check", ...files], {
  cwd: process.cwd(),
  stdio: "inherit",
});
if (result.error !== undefined) throw result.error;
process.exitCode = result.status ?? 1;
