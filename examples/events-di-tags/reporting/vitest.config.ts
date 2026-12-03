import { fileURLToPath } from "node:url";

import { autometa } from "@autometa/vitest-plugins";
import { defineConfig } from "vitest/config";

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  plugins: [autometa()],
  test: {
    environment: "node",
    globals: false,
    include: ["features/**/*.feature"],
    server: {
      deps: {
        external: [/node_modules/],
        inline: ["uuid"],
      },
    },
  },
});
