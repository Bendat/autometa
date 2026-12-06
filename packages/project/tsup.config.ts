import { createTsupConfig } from "tsup-config";

export default createTsupConfig({
  tsconfig: "./tsconfig.bundle.json",
  entryPoints: [
    "src/index.ts",
    "src/pure/index.ts",
    "src/runtime/index.ts",
    "src/rc/index.ts",
    "src/tree/index.ts",
    "src/testing/index.ts",
  ],
  dts: false, // Use tsc post-build to emit declarations into dist/
});
