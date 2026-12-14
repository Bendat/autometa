import { defineConfig } from "@autometa/autometa/config";

// The settings fail schema validation (`runner` is not a runner Autometa knows). This is not a
// load failure: it keeps its own report and exit code 1, not AM1002 and 3.
export default defineConfig({
  default: {
    runner: "mocha",
    roots: { features: ["../features"], steps: ["../src/steps"] },
  },
} as never);
