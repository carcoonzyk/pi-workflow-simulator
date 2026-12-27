import { defineConfig } from "vitest/config";

export default defineConfig({
  // Toolkit backups are evidence, not a second test suite or package root.
  test: { include: ["test/**/*.test.ts"] },
});
