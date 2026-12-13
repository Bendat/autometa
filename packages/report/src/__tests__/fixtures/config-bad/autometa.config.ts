import { defineConfig } from "@autometa/config";

// An accent the report does not have: the config's own validation refuses it.
export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["features"], steps: ["steps"] },
    reporting: { report: { accent: "teal" as never } },
  },
});
