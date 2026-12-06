import { createTsupConfig } from "tsup-config";

export default createTsupConfig({
  tsconfig: "./tsconfig.bundle.json",
  entryPoints: ["src/index.ts", "src/bin.ts"],
  // Declarations (.d.ts and .d.cts) are emitted by `build:types` (tsc, then
  // scripts/emit-cjs-declarations.mjs), so every declaration write happens in
  // the task that dependents wait on.
  dts: false,
});
