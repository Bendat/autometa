import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["features"], steps: ["default-steps"] },
  },
  environments: {
    ci: { roots: { features: ["features"], steps: ["ci-steps"] } },
  },
});
