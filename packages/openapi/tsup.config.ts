import { createTsupConfig } from "tsup-config";

export default createTsupConfig({
  tsconfig: "./tsconfig.bundle.json",
  entryPoints: ["src/index.ts", "src/generate/index.ts", "src/runner/index.ts"],
  dts: false, // Use tsc post-build to emit declarations into dist/
});
