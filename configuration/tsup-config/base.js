import { builtinModules } from "node:module";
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

/**
 * tsup plugin that drops the `node:` prefix from Node built-in imports in the CommonJS output. tsup 7 did this on its own
 * for `cjs` only; tsup 8 does it for every format, or for none with `removeNodeProtocol: false`, so the base config turns
 * that off and this keeps the `.cjs` files as they were. Built-ins that exist only with the prefix (`node:test`) stay.
 * It runs on the finished chunk and changes no line breaks, so the source maps still lead to the right lines.
 *
 * A plain CommonJS chunk holds `require("node:fs")`. With `splitting`, tsup builds ES module chunks and converts them to
 * CommonJS after the plugins have run, so the chunk still holds `import ... from "node:fs"` (esbuild writes those at the
 * start of a line).
 */
const NODE_BUILTIN = "([a-z_]+(?:\\/[a-z_]+)*)";
const NODE_PROTOCOL_REQUIRE = new RegExp(`\\brequire\\((["'])node:${NODE_BUILTIN}\\1\\)`, "g");
const NODE_PROTOCOL_IMPORT = new RegExp(`^((?:import|export)\\b[^"'\\n]*\\bfrom\\s*|import\\s*)(["'])node:${NODE_BUILTIN}\\2`, "gm");
const NODE_PROTOCOL_DYNAMIC_IMPORT = new RegExp(`\\bimport\\((["'])node:${NODE_BUILTIN}\\1\\)`, "g");
const nodeProtocolInCjsPlugin = {
  name: "node-protocol-in-cjs",
  renderChunk(code, info) {
    if (this.format !== "cjs" || info.type !== "chunk") return undefined;
    const keepUnlessBuiltin = (call, name, stripped) => (builtinModules.includes(name) ? stripped : call);
    let result = code.replace(NODE_PROTOCOL_REQUIRE, (call, quote, name) =>
      keepUnlessBuiltin(call, name, `require(${quote}${name}${quote})`)
    );
    if (this.splitting) {
      result = result
        .replace(NODE_PROTOCOL_IMPORT, (call, head, quote, name) => keepUnlessBuiltin(call, name, `${head}${quote}${name}${quote}`))
        .replace(NODE_PROTOCOL_DYNAMIC_IMPORT, (call, quote, name) => keepUnlessBuiltin(call, name, `import(${quote}${name}${quote})`));
    }
    return result === code ? undefined : { code: result };
  },
};

/**
 * tsup plugin that writes the drive letter of a Windows output path in lower case. With `splitting`, tsup turns the ES module
 * chunks into CommonJS with sucrase and lays the new source map over esbuild's, matching the two by the chunk's path. The
 * source-map library lower-cases a drive letter in one of the two and not in the other, so a path such as `D:\a\dist\x.cjs`
 * matches nothing, the map of the `.cjs` chunk then leads back to the chunk itself, and `scripts/source-maps.spec.ts` fails
 * (it did on the Windows CI runner with tsup 8; tsup 7 passed there). This runs before tsup's own plugins, so the
 * `splitting` conversion sees the lower-case path. Any other path is left as it is.
 */
const lowerDriveLetterPlugin = {
  name: "lower-drive-letter",
  renderChunk(_code, info) {
    if (this.format === "cjs" && this.splitting) info.path = info.path.replace(/^[A-Z]:/, (drive) => drive.toLowerCase());
    return undefined;
  },
};

export const createTsupConfig = (options = {}) => {
  // Destructure so we can merge arrays instead of replacing
  const { external: userExternal = [], esbuildPlugins: userPlugins = [], plugins: userTsupPlugins = [], ...rest } = options;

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
    // tsup 7 stripped the `node:` prefix from the built-in imports of the CommonJS output only. tsup 8 strips it from every format
    // (`removeNodeProtocol`, on by default), so the `.js` files would stop reading `node:fs`. The option is off here and
    // `nodeProtocolInCjsPlugin` (below) strips it from the `.cjs` files, which keeps both outputs as they were.
    // `scripts/node-protocol.spec.ts` checks the built packages.
    removeNodeProtocol: false,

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

    // tsup plugins (they work on the finished chunks, unlike the esbuild plugins above)
    plugins: [lowerDriveLetterPlugin, nodeProtocolInCjsPlugin, ...userTsupPlugins],

    // TypeScript settings - generate declaration files
    dts: true,

    // Override with remaining user options (won't clobber external/plugins now)
    ...rest,
  });
};

export default createTsupConfig();
