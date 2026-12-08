import { createTsupConfig } from "tsup-config";

export default createTsupConfig({
  tsconfig: "./tsconfig.bundle.json",
  // `src/runner/` is its own entry point (`@autometa/http/runner`). It must not carry a second copy of the client: with
  // shared chunks, both entries load one copy of `HTTP` and of the error classes, so `instanceof HTTP`, `instanceof
  // HTTPError` and `HTTP.registerSharedPlugin` mean the same for a project's own client and for the one `httpClient(...)`
  // builds. (A self-import of `@autometa/http` would also do in Node, but a bundler that resolves workspace links, Vite
  // among them, does not follow a package's reference to itself.) `test/runner-dist.test.ts` checks the built files.
  entryPoints: ["src/index.ts", "src/runner/index.ts", "src/steps/index.ts"],
  splitting: true,
  dts: false, // Emit declarations with tsc after bundling for consistent outputs.
});
