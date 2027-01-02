import { defineConfig } from "@autometa/autometa/config";

// The fixture is a project of its own. `modules.discover` makes groups/bar a group and groups/bar/walk-in a module of it.
// The module has no node file: it needs none, and its feature runs on the group's node, with the group's steps.
export default defineConfig({
  default: {
    runner: "standalone",
    roots: { features: ["groups"], steps: ["suite.ts", "groups/**/node.ts", "groups/**/*.steps.ts"] },
    modules: { stepScoping: "scoped", discover: "groups" },
  },
});
