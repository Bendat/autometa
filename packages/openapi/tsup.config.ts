import { createTsupConfig } from "tsup-config";

// `@scalar/json-magic` is ES-module only. It is bundled into both outputs so `loadSpec` needs
// neither a `require()` of an ES module (only Node 20.19+ and 22.12+ allow it) nor a dynamic
// `import()` (a Jest test file runs in a vm context where that throws).
export default createTsupConfig({
  tsconfig: "./tsconfig.bundle.json",
  entryPoints: ["src/index.ts", "src/generate/index.ts", "src/runner/index.ts"],
  dts: false, // Use tsc post-build to emit declarations into dist/
  skipNodeModulesBundle: false,
  noExternal: [/^@scalar\/(json-magic|helpers)(\/.*)?$/],
});
