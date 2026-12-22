import { createTsupConfig } from "tsup-config";

const shared = {
  tsconfig: "./tsconfig.bundle.json",
  dts: false, // Declarations are emitted by the dedicated tsc build step
} as const;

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
});
