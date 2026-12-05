import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { describe, expect, it } from "vitest";

import { autometa } from "../index";

const project = join(
  dirname(fileURLToPath(import.meta.url)),
  "fixtures",
  "discovery",
  "above-root"
);

describe("legacy transform: vite resolves the generated globs when the config is above the Vite root", () => {
  it("expands the step and event globs to the files outside the root", async () => {
    const server = await createServer({
      root: join(project, "tests"),
      configFile: false,
      logLevel: "silent",
      plugins: [autometa({ legacy: true })],
      server: { middlewareMode: true, hmr: false, watch: null },
      optimizeDeps: { noDiscovery: true },
    });
    try {
      const result = await server.transformRequest("/features/root.feature");
      const code = result?.code ?? "";
      expect(code).toContain("steps/root.steps.ts");
      expect(code).toContain("events/root.events.ts");
    } finally {
      await server.close();
    }
  });
});
