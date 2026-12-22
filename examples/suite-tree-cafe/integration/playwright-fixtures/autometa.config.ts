import { defineConfig } from "@autometa/autometa/config";

// A project of its own, as ./import-order is. `plain` declares none of Playwright's fixtures and `screen` asks for `page`.
export default defineConfig({
  default: {
    runner: "playwright",
    roots: {
      features: ["groups"],
      steps: ["suite.ts", "groups/**/node.ts"],
    },
    modules: {
      stepScoping: "scoped",
      groups: { plain: { root: "groups/plain" }, screen: { root: "groups/screen" } },
    },
  },
});
