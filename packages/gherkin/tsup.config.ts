import { readFile } from "node:fs/promises";
import { createTsupConfig } from "tsup-config";

const shared = {
  tsconfig: "./tsconfig.bundle.json",
  dts: false, // Declarations are emitted by the dedicated tsc build step
} as const;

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
// messages 33 onwards). They are bundled into both outputs: a CommonJS
// `require()` of an ES module only works on Node 20.19+ / 22.12+, and on Node 20
// the ESM build would print an "Importing JSON modules is an experimental
// feature" warning for the dialect table that gherkin imports.
export default createTsupConfig({
  ...shared,
  skipNodeModulesBundle: false,
  noExternal: [/^@cucumber\/(gherkin|messages)(\/.*)?$/],
  external: ["uuid"],
  esbuildPlugins: [stripJsonImportAttributes],
});
