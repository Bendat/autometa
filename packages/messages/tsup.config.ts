import { readFile } from "node:fs/promises";
import { createTsupConfig } from "tsup-config";

/**
 * `@cucumber/gherkin` imports its dialect table with an import attribute
 * (`with { type: "json" }`), which the esbuild bundled with tsup 7 cannot
 * parse. esbuild already loads `.json` files by extension, so the attribute is
 * redundant for bundling and is stripped here.
 */
const stripJsonImportAttributes = {
  name: "strip-json-import-attributes",
  setup(build: {
    onLoad: (
      options: { filter: RegExp },
      callback: (args: { path: string }) => Promise<{ contents: string; loader: "js" }>
    ) => void;
  }) {
    build.onLoad({ filter: /@cucumber[\\/]gherkin[\\/]dist[\\/].*\.js$/ }, async (args) => ({
      contents: (await readFile(args.path, "utf8")).replace(
        /\s+with\s*\{\s*type:\s*['"]json['"]\s*\}/g,
        ""
      ),
      loader: "js",
    }));
  },
};

// `@cucumber/gherkin` and `@cucumber/messages` are ESM-only (gherkin 40 and
// messages 33 onwards). They are bundled into both outputs, as in `@autometa/gherkin`: a CommonJS
// `require()` of an ES module only works on Node 20.19+ / 22.12+, and on Node 20 the ESM build
// would print an "Importing JSON modules is an experimental feature" warning for the dialect table.
export default createTsupConfig({
  tsconfig: "./tsconfig.bundle.json",
  // `testing` is the test-only entry (`@autometa/messages/testing`); nothing in `index` imports it.
  // `view` (the scenario view and its reducer) and `terminal` (the terminal renderer) are entries of their own:
  // `index` does not import either, so a reader of the stream does not load picocolors or @babel/code-frame.
  // `internal` (not public API, shared by cli and report) is the words of a load's groups, periods and examples, which
  // import nothing, so the report's browser app takes them alone (the rest is shaken out), and the view reducer with
  // attachment bodies, for `autometa perf`.
  entryPoints: [
    "src/index.ts",
    "src/testing/index.ts",
    "src/view/index.ts",
    "src/terminal/index.ts",
    "src/internal.ts",
  ],
  dts: false, // Declarations are emitted by the dedicated tsc build step
  skipNodeModulesBundle: false,
  noExternal: [/^@cucumber\/(gherkin|messages)(\/.*)?$/],
  external: ["uuid"],
  esbuildPlugins: [stripJsonImportAttributes],
});
