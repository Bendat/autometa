# Gherkin

## 1.0.0

### Major Changes

- 606deadc7: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.
- 7fceebdc9: Nine registered symbols now take the one naming of the packages: `@autometa/<package>/<kebab-name>`. The gherkin table and doc-string specs are `@autometa/gherkin/table-spec` and `@autometa/gherkin/doc-string-spec`; the pending scenario error is `@autometa/executor/pending`; the step data carriers are `@autometa/executor/step-data-table`, `step-doc-string`, `step-doc-string-media-type`, `step-runtime` and `step-metadata`; the gherkin error context is `@autometa/errors/gherkin-context`. **Breaking:** a copy that predates this release does not recognise the renamed symbols, so a table or doc-string spec, a pending marker or a step's data made by one release is not seen by the other. Upgrade the Autometa packages together, as for the shared-state change.
- 39896e93e: Autometa v1 rewrite: start the `-rc` prerelease line for the new major version series (HTTP is a breaking change from v1 and becomes v2).

  This release candidate includes:

  **Breaking Changes:**

  - Complete v1 rewrite with new architecture and API
  - HTTP package breaking changes (now v2)

  **Fixes:**

  - `dto-builder`: Omit undefined validator in extend config
  - `dto-builder`: Factory extend with defaults and methods support
  - `test-builder`: Avoid non-null assertions in edit distance calculation
  - `assertions`: Move HTTP matcher placeholder out of test files
  - `runner`: Make JSON.stringify(world) safe
  - `http`: Avoid double query serialization in axios transport

  **Improvements:**

  - `testrail-cucumber`: Harden Gherkin parsing and attach rule metadata
  - `cli`: Improve test stability (ANSI color handling, control regex)
  - `bind-decorator`: Add error case test coverage to meet 90% threshold
  - Build stability: Isolated tsbuildinfo for type builds
  - CI workflows: Fixed shell quoting in version detection across all workflows
  - Examples: Align tsconfigs and use this-bound step functions

  **Documentation:**

  - Expanded lifecycle and runtime architecture docs
  - New discovery and from-scratch getting started guides
  - Updated configuration and HTTP client reference

### Minor Changes

- 5d7ccb7d4: feat(errors): `DiagnosticError`, the one class for an error that has a code (D-115)

  - `DiagnosticError extends AutomationError`: `code` (`AM` and four digits), `detail` (the text without the code), `message` (`AM2507: <detail>`, one form), `exitCode` (only on an error that stops a command), `docs` (the code's section in the error-code reference, a getter that is not in the serialised error), `diagnostics` (for an error that stands for several findings) and `cause`. `new DiagnosticError(code, detail, { cause, exitCode, diagnostics, message })`.
  - `isDiagnosticError(value)` answers by shape (an `Error` whose `code` is `AM` and four digits), so it holds between an ES module's copy of the package and a CommonJS one, where `instanceof` does not.
  - `Diagnostic { code, severity, message }`, `DiagnosticSeverity` and `formatDiagnostic` (`AM1004 error: text`) move here from `@autometa/project`, which re-exports them. `formatDiagnosticError(error)` gives the lines a command prints for an error that stops it, and `ERROR_CODES_URL` is where the reference lives.

  See [What an error carries](https://bendat.github.io/autometa/docs/reference/error-codes#what-an-error-carries).

- feb820939: New `sharedState(name, version, owner)`, the one way Autometa's packages keep state that every copy of a package, and the packages that read it, share, and AM1021.

  State that has to be one per process (the suite tree's registry, the event bus, the executor's step scope, and so on) used to sit on `globalThis` under keys in three styles. It is now one entry of one table, `globalThis[Symbol.for("@autometa/seams")]`, beside the version of its shape and the package that keeps it. The handle has `read()`, `getOrCreate(create)`, `set(value)` and `clear()`.

  ```ts
  import { sharedState } from "@autometa/errors";

  const registry = sharedState<Registry>(
    "@autometa/suite-tree/registry",
    1,
    "@autometa/suite-tree"
  );
  registry.getOrCreate(() => ({ nodes: new Map(), registrations: [] }));
  ```

  When two packages in one process disagree about the version of a state (releases that were not published together), the call that finds out throws [AM1021](https://bendat.github.io/autometa/docs/reference/error-codes#am1021), a `DiagnosticError` with exit code `3`, names the state, both packages and both versions, and says to run `pnpm why`. The state that was there is left as it was. `autometa verify` prints it as one line.

  For Autometa's own packages: it is marked `@internal`, and a suite or a host does not use it. The page "State shared between copies of a package" under Architecture has the table of states and the rule for raising a version.

- 5eb7f5b3e: One rule now decides which stack frames belong to Autometa, and the executor and the CLI both use it. It lives in the Node-only subpath `@autometa/errors/node` as `isFrameworkStackFile`, with the `PackageManifest` and `PackageNameReader` types it reads folders through. The main `@autometa/errors` entry no longer imports Node built-ins, so `@autometa/project/pure` stays browser-safe. A package whose `package.json` says `"private": true` is never the framework, so a step file in a private `@autometa/*` example or conformance project is the project's own code: a failed `ensure` there now points its code frame at the line that threw, not at the step definition. The CLI's failure output drops the frames of `packages/assertions` and of other workspace packages that the old rule missed, and it no longer keeps the first frame of a stack whatever it is. It cuts to the project's frames before it limits their number.
- 7d190df36: Add `unique` and `run` to the world, and `#(unique)` and `#(uniqueInt)` to HTTP placeholders.

  - `unique.int(name?)` and `unique.id(name?)` make values no other call of the run makes, across all of its workers. An id is `<run>-<worker>-<proc>-<n>`, where `proc` is a short random text chosen once for each process, so ids never collide, even when a host starts a worker again under its old number. An integer is from 1 to 2147483646, taken from a stretch of the run's circle that belongs to the worker. Integers never collide inside a run on the standalone runtime; on Vitest, Jest and Playwright a process cannot know its worker number is new, so it starts at a random place of its stretch and a collision is very unlikely, not impossible. Two runs going at once can also draw the same integer, rarely, and the how-to says how rarely. A name gives the same value for the rest of the scenario and a new one in the next. A range that is used up is `AM2536`.
  - `run.id` is the id of the run, shared with every worker and written as the `id` of `testRunStarted` in the Messages stream, and `run.worker` is the worker's number (`0` with no workers). `autometa run` makes the id (or takes `AUTOMETA_RUN_ID`) and hands it to workers and native runners; the Vitest plugin and the Playwright loader's `register` entry share one from their own process. A bad `AUTOMETA_RUN_ID` or `AUTOMETA_WORKER` is `AM2537`.
  - `unique` and `run` are reserved world names: a fixture of either name is `AM2511`. In HTTP steps `unique` and `uniqueInt` are reserved placeholder roots, so a pack cannot declare them as functions, arguments or saved responses.
  - A worker the standalone runtime starts to replace one that ended gets a new number, so it cannot repeat a value.
  - `sharedState` takes a `{ lifetime: "process" }` option for state that must outlive a sandbox (a Jest worker's second test file). It keeps the same version and AM1021 checks, on a process-wide anchor. The counts behind `unique` use it.

### Patch Changes

- 8c26bb0f5: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/autometa` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- 89999cbd2: A failure's code frame no longer lands in a dependency. A dry run whose step did not resolve showed a code frame at commander's `parseAsync` in `node_modules`. `isFrameworkStackFile` (the one rule for whose stack frame is whose, from `@autometa/errors/node`) now treats any frame under a `node_modules` folder as not the project's, so the code frame is the project's own first frame, or the step definition's line, or none; the dependency's frames are counted in the "n frames hidden" line, and `AUTOMETA_STACK=full` still prints them.
- 0c8261b34: The built files of every package now carry source maps that lead back to the right lines of the source. They were tens of lines off, because the shared build configuration ran Rollup over each bundle after esbuild (`treeshake: true`) and the maps Rollup wrote did not follow the code it moved. A code frame, the `Step definition file:line` of a failing step, a hook's call site and the stack of an error read from an installed package could name a neighbouring line. The build now leaves Rollup out (esbuild still drops what a bundle does not use) and shims `import.meta.url` in the `.cjs` files, so the output differs from before only in being a little larger (a few percent for most packages) and in the maps being correct. `@autometa/executor` and `@autometa/project` also find the tag-expression parser in the CommonJS build, where the package hands over its own `module.exports` as `default`.
- 194871e06: Introduce the unified umbrella package `@autometa/autometa` that re-exports user-facing APIs and exposes the `autometa` CLI. Migrate example projects to use `@autometa/autometa` subpaths to simplify installation and imports.

  Internal fixes:

  - Remove TypeScript `declare` fields in `@autometa/injection` and `@autometa/errors` to improve compatibility with certain transpilers.
  - Convert several `@autometa/executor` re-exports to type-only to avoid runtime export issues under various transforms.

  Example improvements:

  - Playwright example now uses ESNext/Bundler module resolution and exports a fully-typed `ensure` facade with domain plugins (response/json/recipes/order/runtime) to fix `ensure.response` typing.
  - Parameter types updated to avoid `unknown` on region expectations.

  No breaking API changes to existing packages, but consumers are encouraged to adopt `@autometa/autometa` for a simpler DX.

- c341ae79b: Roll prerelease tag to rc.1+ for the v1 rewrite packages (rc2 drop).
- 09aae0fa0: Point `typesVersions` at the published `dist` declarations. They pointed at `src`, which is not published, so installed copies had no types under `moduleResolution: "node"`.

## 1.0.0-rc.3

### Major Changes

- 606deadc7: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.
- 7fceebdc9: Nine registered symbols now take the one naming of the packages: `@autometa/<package>/<kebab-name>`. The gherkin table and doc-string specs are `@autometa/gherkin/table-spec` and `@autometa/gherkin/doc-string-spec`; the pending scenario error is `@autometa/executor/pending`; the step data carriers are `@autometa/executor/step-data-table`, `step-doc-string`, `step-doc-string-media-type`, `step-runtime` and `step-metadata`; the gherkin error context is `@autometa/errors/gherkin-context`. **Breaking:** a copy that predates this release does not recognise the renamed symbols, so a table or doc-string spec, a pending marker or a step's data made by one release is not seen by the other. Upgrade the Autometa packages together, as for the shared-state change.

### Minor Changes

- 5d7ccb7d4: feat(errors): `DiagnosticError`, the one class for an error that has a code (D-115)

  - `DiagnosticError extends AutomationError`: `code` (`AM` and four digits), `detail` (the text without the code), `message` (`AM2507: <detail>`, one form), `exitCode` (only on an error that stops a command), `docs` (the code's section in the error-code reference, a getter that is not in the serialised error), `diagnostics` (for an error that stands for several findings) and `cause`. `new DiagnosticError(code, detail, { cause, exitCode, diagnostics, message })`.
  - `isDiagnosticError(value)` answers by shape (an `Error` whose `code` is `AM` and four digits), so it holds between an ES module's copy of the package and a CommonJS one, where `instanceof` does not.
  - `Diagnostic { code, severity, message }`, `DiagnosticSeverity` and `formatDiagnostic` (`AM1004 error: text`) move here from `@autometa/project`, which re-exports them. `formatDiagnosticError(error)` gives the lines a command prints for an error that stops it, and `ERROR_CODES_URL` is where the reference lives.

  See [What an error carries](https://bendat.github.io/autometa/docs/reference/error-codes#what-an-error-carries).

- feb820939: New `sharedState(name, version, owner)`, the one way Autometa's packages keep state that every copy of a package, and the packages that read it, share, and AM1021.

  State that has to be one per process (the suite tree's registry, the event bus, the executor's step scope, and so on) used to sit on `globalThis` under keys in three styles. It is now one entry of one table, `globalThis[Symbol.for("@autometa/seams")]`, beside the version of its shape and the package that keeps it. The handle has `read()`, `getOrCreate(create)`, `set(value)` and `clear()`.

  ```ts
  import { sharedState } from "@autometa/errors";

  const registry = sharedState<Registry>(
    "@autometa/suite-tree/registry",
    1,
    "@autometa/suite-tree"
  );
  registry.getOrCreate(() => ({ nodes: new Map(), registrations: [] }));
  ```

  When two packages in one process disagree about the version of a state (releases that were not published together), the call that finds out throws [AM1021](https://bendat.github.io/autometa/docs/reference/error-codes#am1021), a `DiagnosticError` with exit code `3`, names the state, both packages and both versions, and says to run `pnpm why`. The state that was there is left as it was. `autometa verify` prints it as one line.

  For Autometa's own packages: it is marked `@internal`, and a suite or a host does not use it. The page "State shared between copies of a package" under Architecture has the table of states and the rule for raising a version.

- 5eb7f5b3e: One rule now decides which stack frames belong to Autometa, and the executor and the CLI both use it. It lives in the Node-only subpath `@autometa/errors/node` as `isFrameworkStackFile`, with the `PackageManifest` and `PackageNameReader` types it reads folders through. The main `@autometa/errors` entry no longer imports Node built-ins, so `@autometa/project/pure` stays browser-safe. A package whose `package.json` says `"private": true` is never the framework, so a step file in a private `@autometa/*` example or conformance project is the project's own code: a failed `ensure` there now points its code frame at the line that threw, not at the step definition. The CLI's failure output drops the frames of `packages/assertions` and of other workspace packages that the old rule missed, and it no longer keeps the first frame of a stack whatever it is. It cuts to the project's frames before it limits their number.
- 7d190df36: Add `unique` and `run` to the world, and `#(unique)` and `#(uniqueInt)` to HTTP placeholders.

  - `unique.int(name?)` and `unique.id(name?)` make values no other call of the run makes, across all of its workers. An id is `<run>-<worker>-<proc>-<n>`, where `proc` is a short random text chosen once for each process, so ids never collide, even when a host starts a worker again under its old number. An integer is from 1 to 2147483646, taken from a stretch of the run's circle that belongs to the worker. Integers never collide inside a run on the standalone runtime; on Vitest, Jest and Playwright a process cannot know its worker number is new, so it starts at a random place of its stretch and a collision is very unlikely, not impossible. Two runs going at once can also draw the same integer, rarely, and the how-to says how rarely. A name gives the same value for the rest of the scenario and a new one in the next. A range that is used up is `AM2536`.
  - `run.id` is the id of the run, shared with every worker and written as the `id` of `testRunStarted` in the Messages stream, and `run.worker` is the worker's number (`0` with no workers). `autometa run` makes the id (or takes `AUTOMETA_RUN_ID`) and hands it to workers and native runners; the Vitest plugin and the Playwright loader's `register` entry share one from their own process. A bad `AUTOMETA_RUN_ID` or `AUTOMETA_WORKER` is `AM2537`.
  - `unique` and `run` are reserved world names: a fixture of either name is `AM2511`. In HTTP steps `unique` and `uniqueInt` are reserved placeholder roots, so a pack cannot declare them as functions, arguments or saved responses.
  - A worker the standalone runtime starts to replace one that ended gets a new number, so it cannot repeat a value.
  - `sharedState` takes a `{ lifetime: "process" }` option for state that must outlive a sandbox (a Jest worker's second test file). It keeps the same version and AM1021 checks, on a process-wide anchor. The counts behind `unique` use it.

### Patch Changes

- 8c26bb0f5: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/autometa` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- 89999cbd2: A failure's code frame no longer lands in a dependency. A dry run whose step did not resolve showed a code frame at commander's `parseAsync` in `node_modules`. `isFrameworkStackFile` (the one rule for whose stack frame is whose, from `@autometa/errors/node`) now treats any frame under a `node_modules` folder as not the project's, so the code frame is the project's own first frame, or the step definition's line, or none; the dependency's frames are counted in the "n frames hidden" line, and `AUTOMETA_STACK=full` still prints them.
- 0c8261b34: The built files of every package now carry source maps that lead back to the right lines of the source. They were tens of lines off, because the shared build configuration ran Rollup over each bundle after esbuild (`treeshake: true`) and the maps Rollup wrote did not follow the code it moved. A code frame, the `Step definition file:line` of a failing step, a hook's call site and the stack of an error read from an installed package could name a neighbouring line. The build now leaves Rollup out (esbuild still drops what a bundle does not use) and shims `import.meta.url` in the `.cjs` files, so the output differs from before only in being a little larger (a few percent for most packages) and in the maps being correct. `@autometa/executor` and `@autometa/project` also find the tag-expression parser in the CommonJS build, where the package hands over its own `module.exports` as `default`.
- 09aae0fa0: Point `typesVersions` at the published `dist` declarations. They pointed at `src`, which is not published, so installed copies had no types under `moduleResolution: "node"`.

## 1.0.0-rc.2

### Patch Changes

- 194871e0: Introduce the unified umbrella package `@autometa/core` that re-exports user-facing APIs and exposes the `autometa` CLI. Migrate example projects to use `@autometa/core` subpaths to simplify installation and imports.

  Internal fixes:

  - Remove TypeScript `declare` fields in `@autometa/injection` and `@autometa/errors` to improve compatibility with certain transpilers.
  - Convert several `@autometa/executor` re-exports to type-only to avoid runtime export issues under various transforms.

  Example improvements:

  - Playwright example now uses ESNext/Bundler module resolution and exports a fully-typed `ensure` facade with domain plugins (response/json/recipes/order/runtime) to fix `ensure.response` typing.
  - Parameter types updated to avoid `unknown` on region expectations.

  No breaking API changes to existing packages, but consumers are encouraged to adopt `@autometa/core` for a simpler DX.

## 1.0.0-rc.1

### Patch Changes

- Roll prerelease tag to rc.1+ for the v1 rewrite packages (rc2 drop).

## 1.0.0-rc.0

### Major Changes

- 39896e93: Autometa v1 rewrite: start the `-rc` prerelease line for the new major version series (HTTP is a breaking change from v1 and becomes v2).

  This release candidate includes:

  **Breaking Changes:**

  - Complete v1 rewrite with new architecture and API
  - HTTP package breaking changes (now v2)

  **Fixes:**

  - `dto-builder`: Omit undefined validator in extend config
  - `dto-builder`: Factory extend with defaults and methods support
  - `test-builder`: Avoid non-null assertions in edit distance calculation
  - `assertions`: Move HTTP matcher placeholder out of test files
  - `runner`: Make JSON.stringify(world) safe
  - `http`: Avoid double query serialization in axios transport

  **Improvements:**

  - `testrail-cucumber`: Harden Gherkin parsing and attach rule metadata
  - `cli`: Improve test stability (ANSI color handling, control regex)
  - `bind-decorator`: Add error case test coverage to meet 90% threshold
  - Build stability: Isolated tsbuildinfo for type builds
  - CI workflows: Fixed shell quoting in version detection across all workflows
  - Examples: Align tsconfigs and use this-bound step functions

  **Documentation:**

  - Expanded lifecycle and runtime architecture docs
  - New discovery and from-scratch getting started guides
  - Updated configuration and HTTP client reference

## 0.2.2

### Patch Changes

- 3fe2ad4: fix: revert dependency change on errors (breaks with jest)

## 0.2.1

### Patch Changes

- 3493bb6: fix: use 'merge-error-cause' library to format errors

## 0.2.0

### Minor Changes

- b5ce008: feat: errors now print before throwing

## 0.1.4

### Patch Changes

- 04ed85d: feat: added HTP client based on axios

## 0.1.3

### Patch Changes

- 53f958e1: Fix: steps not executing onStepEnded event when an error was thrown

## 0.1.2

### Patch Changes

- 12bd4b1e: fix: hooks not handling errors correctly

## 0.1.1

### Patch Changes

- e8f02f3a: Small bug fixes, unit test coverage, tag expressions

## 0.1.0

### Minor Changes

- 554b77e: Releasing packages

## 0.3.1

### Patch Changes

- 6a4a9ac: Swapped project type to "composite", unified build system for most projects

## 0.3.0

### Minor Changes

- b48f577: Added initial implemention of scopes and updated `overloads`

## 0.2.1

### Patch Changes

- cfc35f4: Update build systems on packages to use tsup

## 0.2.0

### Minor Changes

- 0a27508: Created "gherkin" package to help split up cucumber-runner
