import { createTsupConfig } from "tsup-config";

export default createTsupConfig({
  entryPoints: ["src/index.ts", "src/runtime.ts"],
  tsconfig: "./tsconfig.bundle.json",
  dts: false, // Emit declarations with tsc after bundling for consistent outputs.
  external: ["jest"],
});
