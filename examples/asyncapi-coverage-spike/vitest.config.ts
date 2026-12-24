import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// The spike reads the workspace packages from source, so nothing needs building first.
const source = (path: string) => fileURLToPath(new URL(`../../packages/${path}`, import.meta.url));

export default defineConfig({
  resolve: {
    alias: [
      { find: "@autometa/http/envelopes", replacement: source("http/src/envelopes/index.ts") },
      { find: "@autometa/errors", replacement: source("errors/src/index.ts") },
    ],
  },
  test: { include: ["test/**/*.test.ts"] },
});
