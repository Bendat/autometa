import { defineConfig } from "vitest/config";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  test: {
    coverage: {
      include: ["src/**/*.{ts,tsx}"],
    },
    include: ["src/**/*.{test,spec}.ts"],
    exclude: ["**/node_modules/**", "**/dist/**", "**/build/**", "**/coverage/**"],
    globals: true,
    // CLI tests build real projects on disk, load their config through the TypeScript loader and sometimes run git.
    // Vitest's 5 s default is too tight for Windows runners (verify.docs.test.ts and verify.test.ts timed out there
    // repeatedly); 30 s leaves room for a slow runner and still fails a test that hangs.
    testTimeout: 30_000,
    // The specs compare what a run prints, and this repository's own CI would otherwise have each run write log groups
    // (`reporting.ciGroups: "auto"`). A spec of the groups sets the variable it wants.
    env: { GITHUB_ACTIONS: "", GITLAB_CI: "", TF_BUILD: "" },
    // The tests run projects in this process, and the runtime imports the bundle it compiled of their step files. Node
    // loads that bundle in a real run, and must here too: Vitest would otherwise run it as its own module, and a step's
    // source position, which is read from the stack and the bundle's inline source map, would be lost.
    server: { deps: { external: [/[\\/]__modules__\.[cm]js/] } },
  },
  resolve: {
    alias: {
      "@autometa/config": resolve(__dirname, "../config/src/index.ts"),
      "@autometa/runner": resolve(__dirname, "../runner/src/index.ts"),
      "@autometa/gherkin": resolve(__dirname, "../gherkin/src/index.ts"),
    },
  },
});
