import { defineConfig } from "tsup";

/**
 * Esbuild plugin that forces @autometa/* imports to stay external.
 * This runs before tsconfig path resolution, so even if paths alias
 * @autometa/foo to a relative file, we intercept the bare specifier
 * and mark it external immediately.
 */
const externalAutometaPlugin = {
  name: "external-autometa",
  setup(build) {
    build.onResolve({ filter: /^@autometa\// }, (args) => ({
      path: args.path,
      external: true,
    }));
  },
};

export const createTsupConfig = (options = {}) => {
  // Destructure so we can merge arrays instead of replacing
  const { external: userExternal = [], esbuildPlugins: userPlugins = [], ...rest } = options;

  return defineConfig({
    // Core settings
    // NOTE: We intentionally do not clean `dist/` here.
    // Many packages emit declarations via a dedicated `tsc --build tsconfig.types.json`
    // step (often run as part of `build:types`). If `tsup` cleans `dist/` while
    // another package is concurrently building/consuming those declarations, it
    // can cause transient TS7016/TS6305 failures.
    clean: false,
    format: ["cjs", "esm"],
    sourcemap: true,
    skipNodeModulesBundle: true,

    // Performance optimizations
    target: "es2020",
    outDir: "dist",
    splitting: false, // Disable code splitting for libraries
    // Not `treeshake: true`. That runs Rollup over each bundle after esbuild, and the source maps Rollup hands back no longer
    // lead to the lines of the source (tens of lines off), so a code frame, a step definition's `file:line` or an error's stack
    // read from a built package named a neighbouring line. esbuild already drops what a bundle does not use.
    // `scripts/source-maps.spec.ts` checks the maps of every built package.
    treeshake: false,
    // esbuild leaves `import.meta` empty in CommonJS output, where Rollup (the pass above) used to rewrite `import.meta.url` to
    // the file's own URL. The shim does that, so `createRequire(import.meta.url)` and `register(..., import.meta.url)` still
    // work in the `.cjs` files. It only adds code to a file that reads `import.meta.url` or, in ESM, `__dirname`.
    shims: true,

    // Entry points
    entryPoints: ["src/index.ts"],

    // Bundle analysis
    metafile: false,

    // Override external deps to reduce bundle size
    // Merge shared externals with per-package externals
    external: [
      // Common dependencies that should remain external
      "react",
      "react-dom",
      "@types/node",
      "vitest",
      "typescript",
      /^@autometa\//,
      ...userExternal,
    ],

    // Inject esbuild plugin to guarantee @autometa/* stays external
    esbuildPlugins: [externalAutometaPlugin, ...userPlugins],

    // TypeScript settings - generate declaration files
    dts: true,

    // Override with remaining user options (won't clobber external/plugins now)
    ...rest,
  });
};

export default createTsupConfig();
