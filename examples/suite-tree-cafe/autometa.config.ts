import { defineConfig } from "@autometa/autometa/config";

// A made-up token for the "relay token is kept out of the report" scenario. Set here, not in the scripts, so it works on every OS.
process.env.CAFE_RELAY_TOKEN ??= "relay-token-not-real-0001";

// A project written as a suite tree: the nodes (src/suite.ts and the node.ts of each group and module) are imported
// as step files, and `modules.groups` says where the groups' folders are. Features are placed by their folder, or by
// a `@scope(group:module)` tag when one sits outside the group's folder.
export default defineConfig({
  default: {
    runner: process.env.CAFE_RUNNER === "jest" ? "jest" : process.env.CAFE_RUNNER === "playwright" ? "playwright" : "vitest",
    roots: {
      features: ["src/features", "src/groups"],
      steps: ["src/suite.ts", "src/groups/**/node.ts", "src/groups/**/*.steps.ts"],
    },
    modules: {
      stepScoping: "scoped",
      hoistedFeatures: { scope: "tag", strict: true },
      groups: {
        api: { root: "src/groups/api", modules: ["example", "other", { name: "orders", submodules: ["refunds"] }, "bills", "tabs", "mapped", "technical"] },
        loyalty: { root: "src/groups/loyalty", modules: ["gold"] },
      },
    },
  },
});
