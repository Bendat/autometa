import { autometa } from "@autometa/vitest-plugins";
import { defineConfig } from "vitest/config";

// Used when `autometa run` delegates to Vitest from this folder.
export default defineConfig({
  plugins: [autometa()],
  test: {
    environment: "node",
    globals: false,
    include: ["groups/**/*.feature"],
    server: { deps: { external: [/node_modules/], inline: ["uuid"] } },
  },
});
