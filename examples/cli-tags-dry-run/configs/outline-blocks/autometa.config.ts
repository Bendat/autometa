import { defineConfig } from "@autometa/autometa/config";

// A project of its own, in its own folder. Every path is relative to THIS folder. The work-in-progress
// examples are left out by the default tag filter; `-t @wip` or `--tags` select them.
export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["features"], steps: ["steps"] },
    test: { tagFilter: "not @wip", timeout: [30, "s"] },
  },
});
