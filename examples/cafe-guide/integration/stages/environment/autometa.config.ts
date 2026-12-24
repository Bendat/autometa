import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    roots: {
      features: ["src/features"],
      steps: ["src/suite.ts", "src/steps/**/*.ts"],
    },
  },
  // `-e ci` reads `.env.ci` on top of `.env`.
  environments: {
    ci: {},
  },
});
