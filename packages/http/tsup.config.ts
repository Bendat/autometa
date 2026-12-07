import { createTsupConfig } from "tsup-config";

export default createTsupConfig({
  tsconfig: "./tsconfig.bundle.json",
  entryPoints: ["src/index.ts", "src/runner/index.ts"],
  dts: false, // Emit declarations with tsc after bundling for consistent outputs.
  // Package-specific overrides can go here
  // external: ["some-package-specific-external"]
});
