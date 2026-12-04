import { createTsupConfig } from "tsup-config";

export default createTsupConfig({
  tsconfig: "./tsconfig.bundle.json",
  entryPoints: ["src/index.ts", "src/runtime.ts"],
  dts: false, // Emit declarations with tsc after bundling for consistent outputs.
  external: ["vite", "vitest"],
});
