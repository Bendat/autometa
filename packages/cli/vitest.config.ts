import { defineConfig } from "vitest/config";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  test: {
    include: ["src/**/*.{test,spec}.ts"],
    exclude: ["**/node_modules/**", "**/dist/**", "**/build/**", "**/coverage/**"],
    globals: true,
    // CLI tests build real projects on disk, load their config through the TypeScript loader and sometimes run git.
    // Vitest's 5 s default is too tight for Windows runners (verify.docs.test.ts and verify.test.ts timed out there
    // repeatedly); 30 s leaves room for a slow runner and still fails a test that hangs.
    testTimeout: 30_000,
  },
  resolve: {
    alias: {
      "@autometa/config": resolve(__dirname, "../config/src/index.ts"),
      "@autometa/runner": resolve(__dirname, "../runner/src/index.ts"),
      "@autometa/gherkin": resolve(__dirname, "../gherkin/src/index.ts"),
    },
  },
});
