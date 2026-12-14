import { createTsupConfig } from "tsup-config";

export default createTsupConfig({
  tsconfig: "./tsconfig.bundle.json",
  dts: false,
  entryPoints: [
    "src/index.ts",
    "src/assert.ts",
    "src/http.ts",
    "src/http-steps.ts",
    "src/env.ts",
    "src/openapi.ts",
    "src/openapi-generate.ts",
    "src/openapi-runner.ts",
    "src/events.ts",
    "src/config.ts",
    "src/cucumber.ts",
    "src/gherkin.ts",
    "src/executor.ts",
    "src/scopes.ts",
    "src/injection.ts",
    "src/types.ts",
    "src/errors.ts",
    "src/status-codes.ts",
    "src/dto.ts",
    "src/runner.ts",
    "src/bin.ts",
  ],
});
