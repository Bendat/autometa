import { defineConfig } from "@autometa/autometa/config";

// `runner: "standalone"` says the same thing in the file.
export default defineConfig({
  default: {
    runner: "standalone",
    roots: { features: ["features"], steps: ["steps"] },
  },
});
