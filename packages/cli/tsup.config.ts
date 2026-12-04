import { createTsupConfig } from "tsup-config";

export default createTsupConfig({
  tsconfig: "./tsconfig.bundle.json",
  entryPoints: ["src/index.ts", "src/bin.ts"],
  // Bundled declarations (including the .d.cts files) are emitted by
  // `tsup --dts-only` inside `build:types`, so every declaration write happens
  // in the task that dependents wait on.
  dts: false,
});
