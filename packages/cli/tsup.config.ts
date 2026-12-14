import { createTsupConfig } from "tsup-config";

export default createTsupConfig({
  tsconfig: "./tsconfig.bundle.json",
  // worker.ts is what `fork` starts for each worker of a run with workers (D-144): internal, never imported.
  entryPoints: ["src/index.ts", "src/bin.ts", "src/worker.ts"],
  // Declarations (.d.ts and .d.cts) are emitted by `build:types` (tsc, then
  // scripts/emit-cjs-declarations.mjs), so every declaration write happens in
  // the task that dependents wait on.
  dts: false,
});
