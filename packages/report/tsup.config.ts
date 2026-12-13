import { createTsupConfig } from "tsup-config";

// `dist/app/index.html` is the report's template, built by Vite (`vite build`) before this runs.
// `shims` lets the CommonJS output find it from `import.meta.url`.
export default createTsupConfig({
  tsconfig: "./tsconfig.bundle.json",
  entryPoints: ["src/index.ts", "src/bin.ts"],
  dts: false, // Declarations are emitted by the dedicated tsc build step
  shims: true,
});
