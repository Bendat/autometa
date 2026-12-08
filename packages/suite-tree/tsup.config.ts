import { createTsupConfig } from "tsup-config";

export default createTsupConfig({
  tsconfig: "./tsconfig.bundle.json",
  entryPoints: ["src/index.ts", "src/internal.ts"],
  splitting: true,
  dts: false, // Use tsc post-build to emit declarations into dist/
});
