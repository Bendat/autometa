# @autometa/openapi

## 1.0.0

### Major Changes

- dc873234c: These packages are new in this release and start at 1.0.0, with the rest of Autometa 1.0, instead of 0.x.

### Minor Changes

- 15e4d84f5: refactor(errors): `SpecError` extends `DiagnosticError` (D-115), and `isSpecError` answers by shape

  - `SpecError` extends `DiagnosticError`: its code and `detail` are the first finding's, its `diagnostics` are the findings, and its `exitCode` is 2 (as before). Its message is unchanged.
  - `isSpecError` answers by shape: a coded error named `SpecError` with a list of findings. It holds for an error from another copy of this package, and it no longer holds for a plain error with a `SpecError` name and no code.
  - The package depends on `@autometa/errors`.

- 86550968d: The HTTP `QUERY` method (the safe, idempotent method that carries a request body) is supported. `@autometa/http` adds `"QUERY"` to `HTTPMethod` and a `.query()` verb with the typing, schemas, hooks, retries, ledger records and failure output of the other verbs; the technical steps accept `When I QUERY /path` with the request body steps, and mapped steps accept `request: "QUERY /path"`. `@autometa/openapi` reads OpenAPI 3.2 documents and their `query` operations: they are matched by method and path, generated, and counted by `autometa coverage openapi`. OpenAPI 3.0 and 3.1 specs are read as before, and versions after 3.2 still stop with `AM4403`.
- a7cb693f1: An HTTP client takes its OpenAPI spec by name. `httpClient({ baseUrl, spec: "cafe" })`, `HTTP.create({ spec: "cafe" })`, `http.withSpec("cafe")` and the `spec` and `specs` of `defineHttpSteps` accept the name the config gives the spec in `openapi.specs`, in place of a spec object. The file is read relative to the project's folder, with the `validate` setting the config gives it, once per process, when the client makes its first call (`await http.resolveSpec()` reads it sooner; `http.getSpecName()` returns the name). A call counts toward the spec's coverage exactly as with a spec object, because both hash the file the same way. A spec object still works.

  A name the config does not have is the new `AM4112`, which lists the specs the config does have and the nearest name; a config with no `openapi.specs` gives the same code with a hint. The name is a plain string for now: generated spec-name types are a later idea. `@autometa/http` reads `@autometa/openapi` for this as an optional peer, so a project that never names a spec loads nothing new.

  `@autometa/openapi` exports `selectConfiguredSpecs` and `loadConfiguredSpec`, the resolution of `openapi.specs` that `autometa coverage openapi`, `autometa generate openapi` and the client now share, with the same messages as before. It no longer lists `@autometa/http` as a dev dependency. `@autometa/project` records the config's `openapi.specs` with the project's folder (`recordProjectRoot(root, specs)`) on every host, before the step files load.

  The shared state `@autometa/project/root` is now at version 2, because it carries `openapi.specs`. Its owner and its readers (`@autometa/http`, `@autometa/playwright-executor`) move together: a process that holds a copy of an older release fails with AM1021 instead of reading a config with no specs.

- e6f5e895e: feat(openapi): the coverage document carries the spec's `x-tagGroups`

  `coverage.json` gains an optional `tagGroups` list (`[{ "name": "Sales", "tags": ["orders", "billing"] }]`), copied from the spec's `x-tagGroups` (the Redoc extension) when it declares any, and left out when it does not. A reader can group a large spec's operations by tag the way the spec's author does; Autometa Report uses it to name the group of each tag. The document's version stays 1: a reader that does not know the field ignores it. The exported `CoverageTagGroup` type describes an entry.

- f20e35063: Add API coverage of an OpenAPI spec from the exchange ledger. `autometa coverage openapi --messages <run.ndjson...>` reads one or more run streams (shards and runs merge), measures each spec in `openapi.specs` against the calls recorded with its hash, and writes `<spec>.coverage.json` (complete, `version: 1`) and `<spec>.coverage.md` to `--out` (default `reports`). It counts operations (full, partial or not hit) and declared statuses (`4XX` once, covered by any 4xx; `default` is not a target), and reports undocumented calls, ambiguous matches and undeclared statuses. `--threshold operations=80 statuses=50` and `--fail-on undocumented-operation|undeclared-status|ambiguous-match` gate the report: a failed gate exits 8, and the files are still written. Calls recorded against another version of a spec, or by a client with no spec, are listed as not counted instead of mixed in.

  `@autometa/openapi` exports `computeCoverage`, `renderCoverageMarkdown` and the coverage types (pure), and `@autometa/openapi/runner` exports `runCoverageOpenapi`, `readExchanges` and `parseGate`. New error codes `AM4418` (a run stream that cannot be read) and `AM4419` (an option that cannot be used).

- 4402c7a3b: feat(cli): add `autometa generate openapi`

  - `@autometa/config` gets an `openapi.specs` section: each spec has a name, a `source` file and an optional `validate: "warn"`. Environments merge by spec name, and a misspelt key is reported like any unknown key.
  - `autometa generate openapi [specs...]` reads the section and writes typed code for each spec into `src/generated/openapi/<name>/`. `--check` writes nothing and exits with 1 when a generated file is missing, out of date or left over (`AM4410`). `-c` and `-e` work as for `run`.
  - `@autometa/openapi/runner` is what the command calls: `runGenerateOpenapi` takes the project root and the specs and returns what was written, the warnings and the findings.
  - `@autometa/openapi` is an optional peer dependency of `@autometa/cli`. Without it the command stops with `AM4412`.
  - New codes `AM4411` (no spec to generate, or a name that is not configured) and `AM4412`.

- bcf76a3f1: feat(openapi): generate typed code from a spec

  - `@autometa/openapi/generate` turns a loaded spec into `spec.ts`, `types.ts`, `schemas.ts` and `index.ts`: a TypeScript type for every component schema and for each operation's parameters, request body and responses, and a schema for each body.
  - `checkGenerated` compares the files with what the spec produces now (`AM4410` for each file that differs), and `writeGenerated` only ever replaces files that start with the `@generated by autometa` line.
  - `schemaFor(spec, pointer)` makes a Standard Schema and a Standard JSON Schema out of a schema in the spec. It checks values with the spec's own JSON Schema (draft 2020-12) and reports plain issues with the path to each problem. Other JSON Schema targets give `AM4413`.
  - `isSpecError` recognises a `SpecError` made by either entry point.

- 31f8873a8: Bundle `$ref`s with `@scalar/json-magic` and check against the maintained `@readme/openapi-schemas`, instead of an in-house loader and vendored schemas. `loadSpec` and `runGenerateOpenapi` now return promises. Findings keep their AM44xx codes, files and lines. An anchor reference into another file is reported as AM4405 with a hint, and a relocated `$defs` reference is percent-encoded in `standaloneSchema`.
- 7fe229953: feat(openapi): new package that reads an OpenAPI spec

  - `loadSpec(path)` reads a local OpenAPI 3.0 or 3.1 spec (YAML or JSON), bundles local `$ref` files into one document, validates it against the official OpenAPI schemas, and upgrades 3.0 to the 3.1 model.
  - The returned `SpecHandle` lists operations, parameters, request bodies, responses and component schemas, and finds an operation by id.
  - Every finding carries a code (AM4401 to AM4409, AM4414) and the file, line and column it came from.

- 9248b0ddb: fix(openapi): work from `@autometa/autometa` alone, under Jest, and with `createSpec`

  - `autometa generate openapi` writes code that imports from `@autometa/autometa/openapi` when the project has `@autometa/autometa` installed (so a project with only that and a host package can compile and run it), and from `@autometa/openapi` otherwise, so a project that installs `@autometa/cli` and `@autometa/openapi` keeps working. `--check` makes the same choice. `generateOpenapi` and `runGenerateOpenapi` take a `runtimeImport` option for the package the files import from; with none they write `@autometa/openapi`, so standalone use is unchanged. Only folders generated in a project that has `@autometa/autometa` change: regenerate with `autometa generate openapi`, which rewrites the two import lines (`--check` reports the files as changed until you do).
  - `loadSpec` no longer fails under Jest with `ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING_FLAG`. The ES-module-only library that bundles a spec's files is now bundled into the package instead of loaded with a dynamic `import()`, so it loads the same on every host and every Node version the package supports.
  - `computeSpecHash(document)` is exported (and so from `@autometa/autometa/openapi`): the `sha256:` hash `loadSpec` gives a spec and `autometa coverage openapi` matches recorded calls on. `createSpec` computes it when it is not given a `hash`, so a project that builds its spec with `createSpec` from a document it reads itself needs no hashing code of its own.

- 0c7157b45: Attach an OpenAPI spec to an HTTP client and name the operation of each ledger record. `HTTP.create({ spec })` and `http.withSpec(spec)` give a client a spec (derived clients inherit it), and the ledger fills `spec`, `specHash`, `template`, `operationId` and `match` (`matched`, or `undocumented` when the spec has no such operation) in each exchange record, plus `ambiguous: true` when the match needed the tie-break between templates. A record still never holds the path that was requested, only the spec's template. Plugins see the spec as `exchange.spec`. `@autometa/http` takes any `HttpSpec` (`name`, `hash`, `match(method, path)`); it does not depend on `@autometa/openapi`.

  `@autometa/openapi`: a spec handle (`loadSpec`, `createSpec`) gains `match(method, path)`, and `createMatcher(operations, servers)` is exported. It matches a method and a path relative to the client's base URL: concrete paths first, then the template with the fewest parameter segments, then the longest literal prefix; the first `servers` path prefix is stripped; a query string is ignored.

### Patch Changes

- 8c26bb0f5: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/autometa` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- 7b863ac9b: Fixes the ES module build of `@autometa/autometa` failing to load under Playwright's loader with "Named export 'getPath' not found. The requested module '@jest/expect-utils' is a CommonJS module". These packages imported names from CommonJS dependencies (`@jest/expect-utils`, `jest-diff`, `jest-matcher-utils`, `closest-match`, `@babel/code-frame`, `esbuild`, `cli-highlight`, `yaml`), which Node resolves only for the names it can detect statically. They now read the names off the module namespace, which works under every loader and in the CommonJS build. `import { defineSuite } from "@autometa/autometa"` now works on every runner, Playwright included. `pnpm run verify:entrypoints` fails when a built ES module file imports a named export from a CommonJS-only dependency.
- 0c8261b34: The built files of every package now carry source maps that lead back to the right lines of the source. They were tens of lines off, because the shared build configuration ran Rollup over each bundle after esbuild (`treeshake: true`) and the maps Rollup wrote did not follow the code it moved. A code frame, the `Step definition file:line` of a failing step, a hook's call site and the stack of an error read from an installed package could name a neighbouring line. The build now leaves Rollup out (esbuild still drops what a bundle does not use) and shims `import.meta.url` in the `.cjs` files, so the output differs from before only in being a little larger (a few percent for most packages) and in the maps being correct. `@autometa/executor` and `@autometa/project` also find the tag-expression parser in the CommonJS build, where the package hands over its own `module.exports` as `default`.
- 6956ac7e2: Fix `$anchor` references across files. A `discriminator.mapping` value (or a `$ref`) such as `#cat`, written in a schema that is taken from another file, no longer loses its target when the file is dropped: the schema that declares the anchor is moved into `components.schemas` with it, and the reference points there. An anchor declared in an external file that is a whole OpenAPI document (under `components.schemas`) is now found. A `$ref` to an anchor in another file (`./models.yaml#cat`) is now supported, as the mapping value already was; an anchor the file does not declare is `AM4405`, naming the file.
- 4c2efd592: fix(openapi): generating no longer overwrites hand-written files, and config mistakes carry codes

  - `autometa generate openapi` stops with `AM4415` when a file it would write (`types.ts`, `index.ts`, `schemas.ts`, `spec.ts`) exists without the `@generated by autometa` line. Nothing is written for any spec in the run; `--check` reports the file too. `writeGenerated` throws the same `SpecError`, and `Drift` has a new `foreign` list.
  - Spec names that differ only by case (or trailing dots) are rejected with `AM4417`, in the config schema, after an environment merges, and in `runGenerateOpenapi`.
  - An environment that adds a spec without `source` fails with `AM4416`, naming the config file, exit code 2.
  - `autometa generate openapi` prints config warnings (`AM1004`, an ignored key) on stderr.

- 1688317d4: fix(openapi): schema bundling, model and generated types follow the specification more closely

  - Bundling: an alias that adds constraints (`Positive: { $ref: ./number.json, minimum: 1 }`) no longer stands for the file, so a plain reference to it keeps its meaning. `x-*` entries of `paths` and callbacks are data. `$anchor` references resolve. `discriminator.mapping` references move with the schemas they name. A property named `__proto__` survives. A literal `%` in a path round-trips through pointers.
  - Model: a path item that is a reference points its children at the target; declared `operationId`s are reserved before ids are derived, so acceptance does not depend on path order; a `description` beside a `$ref` is kept.
  - Validation: a rule broken only through `not` or `oneOf` is still reported; two `anyOf`s in an `allOf` each keep their message.
  - Standalone JSON Schema: a pointer below a component keeps its tail, schemas outside `components.schemas` are collected, property names such as `default` are walked, and component names such as `constructor` get a definition.
  - Generated types: `$ref` with sibling constraints is an intersection; `prefixItems` tuples follow `minItems`, `maxItems` and `items`.

- 09aae0fa0: Point `typesVersions` at the published `dist` declarations. They pointed at `src`, which is not published, so installed copies had no types under `moduleResolution: "node"`.
- Updated dependencies [8c26bb0f5]
- Updated dependencies [89999cbd2]
- Updated dependencies [5d7ccb7d4]
- Updated dependencies [0c8261b34]
- Updated dependencies [feb820939]
- Updated dependencies [5eb7f5b3e]
- Updated dependencies [194871e06]
- Updated dependencies [606deadc7]
- Updated dependencies [c341ae79b]
- Updated dependencies [7fceebdc9]
- Updated dependencies [09aae0fa0]
- Updated dependencies [7d190df36]
- Updated dependencies [39896e93e]
  - @autometa/errors@1.0.0

## 1.0.0-rc.0

### Major Changes

- dc873234c: These packages are new in this release and start at 1.0.0, with the rest of Autometa 1.0, instead of 0.x.

### Minor Changes

- 15e4d84f5: refactor(errors): `SpecError` extends `DiagnosticError` (D-115), and `isSpecError` answers by shape

  - `SpecError` extends `DiagnosticError`: its code and `detail` are the first finding's, its `diagnostics` are the findings, and its `exitCode` is 2 (as before). Its message is unchanged.
  - `isSpecError` answers by shape: a coded error named `SpecError` with a list of findings. It holds for an error from another copy of this package, and it no longer holds for a plain error with a `SpecError` name and no code.
  - The package depends on `@autometa/errors`.

- 86550968d: The HTTP `QUERY` method (the safe, idempotent method that carries a request body) is supported. `@autometa/http` adds `"QUERY"` to `HTTPMethod` and a `.query()` verb with the typing, schemas, hooks, retries, ledger records and failure output of the other verbs; the technical steps accept `When I QUERY /path` with the request body steps, and mapped steps accept `request: "QUERY /path"`. `@autometa/openapi` reads OpenAPI 3.2 documents and their `query` operations: they are matched by method and path, generated, and counted by `autometa coverage openapi`. OpenAPI 3.0 and 3.1 specs are read as before, and versions after 3.2 still stop with `AM4403`.
- a7cb693f1: An HTTP client takes its OpenAPI spec by name. `httpClient({ baseUrl, spec: "cafe" })`, `HTTP.create({ spec: "cafe" })`, `http.withSpec("cafe")` and the `spec` and `specs` of `defineHttpSteps` accept the name the config gives the spec in `openapi.specs`, in place of a spec object. The file is read relative to the project's folder, with the `validate` setting the config gives it, once per process, when the client makes its first call (`await http.resolveSpec()` reads it sooner; `http.getSpecName()` returns the name). A call counts toward the spec's coverage exactly as with a spec object, because both hash the file the same way. A spec object still works.

  A name the config does not have is the new `AM4112`, which lists the specs the config does have and the nearest name; a config with no `openapi.specs` gives the same code with a hint. The name is a plain string for now: generated spec-name types are a later idea. `@autometa/http` reads `@autometa/openapi` for this as an optional peer, so a project that never names a spec loads nothing new.

  `@autometa/openapi` exports `selectConfiguredSpecs` and `loadConfiguredSpec`, the resolution of `openapi.specs` that `autometa coverage openapi`, `autometa generate openapi` and the client now share, with the same messages as before. It no longer lists `@autometa/http` as a dev dependency. `@autometa/project` records the config's `openapi.specs` with the project's folder (`recordProjectRoot(root, specs)`) on every host, before the step files load.

  The shared state `@autometa/project/root` is now at version 2, because it carries `openapi.specs`. Its owner and its readers (`@autometa/http`, `@autometa/playwright-executor`) move together: a process that holds a copy of an older release fails with AM1021 instead of reading a config with no specs.

- e6f5e895e: feat(openapi): the coverage document carries the spec's `x-tagGroups`

  `coverage.json` gains an optional `tagGroups` list (`[{ "name": "Sales", "tags": ["orders", "billing"] }]`), copied from the spec's `x-tagGroups` (the Redoc extension) when it declares any, and left out when it does not. A reader can group a large spec's operations by tag the way the spec's author does; Autometa Report uses it to name the group of each tag. The document's version stays 1: a reader that does not know the field ignores it. The exported `CoverageTagGroup` type describes an entry.

- f20e35063: Add API coverage of an OpenAPI spec from the exchange ledger. `autometa coverage openapi --messages <run.ndjson...>` reads one or more run streams (shards and runs merge), measures each spec in `openapi.specs` against the calls recorded with its hash, and writes `<spec>.coverage.json` (complete, `version: 1`) and `<spec>.coverage.md` to `--out` (default `reports`). It counts operations (full, partial or not hit) and declared statuses (`4XX` once, covered by any 4xx; `default` is not a target), and reports undocumented calls, ambiguous matches and undeclared statuses. `--threshold operations=80 statuses=50` and `--fail-on undocumented-operation|undeclared-status|ambiguous-match` gate the report: a failed gate exits 8, and the files are still written. Calls recorded against another version of a spec, or by a client with no spec, are listed as not counted instead of mixed in.

  `@autometa/openapi` exports `computeCoverage`, `renderCoverageMarkdown` and the coverage types (pure), and `@autometa/openapi/runner` exports `runCoverageOpenapi`, `readExchanges` and `parseGate`. New error codes `AM4418` (a run stream that cannot be read) and `AM4419` (an option that cannot be used).

- 4402c7a3b: feat(cli): add `autometa generate openapi`

  - `@autometa/config` gets an `openapi.specs` section: each spec has a name, a `source` file and an optional `validate: "warn"`. Environments merge by spec name, and a misspelt key is reported like any unknown key.
  - `autometa generate openapi [specs...]` reads the section and writes typed code for each spec into `src/generated/openapi/<name>/`. `--check` writes nothing and exits with 1 when a generated file is missing, out of date or left over (`AM4410`). `-c` and `-e` work as for `run`.
  - `@autometa/openapi/runner` is what the command calls: `runGenerateOpenapi` takes the project root and the specs and returns what was written, the warnings and the findings.
  - `@autometa/openapi` is an optional peer dependency of `@autometa/cli`. Without it the command stops with `AM4412`.
  - New codes `AM4411` (no spec to generate, or a name that is not configured) and `AM4412`.

- bcf76a3f1: feat(openapi): generate typed code from a spec

  - `@autometa/openapi/generate` turns a loaded spec into `spec.ts`, `types.ts`, `schemas.ts` and `index.ts`: a TypeScript type for every component schema and for each operation's parameters, request body and responses, and a schema for each body.
  - `checkGenerated` compares the files with what the spec produces now (`AM4410` for each file that differs), and `writeGenerated` only ever replaces files that start with the `@generated by autometa` line.
  - `schemaFor(spec, pointer)` makes a Standard Schema and a Standard JSON Schema out of a schema in the spec. It checks values with the spec's own JSON Schema (draft 2020-12) and reports plain issues with the path to each problem. Other JSON Schema targets give `AM4413`.
  - `isSpecError` recognises a `SpecError` made by either entry point.

- 31f8873a8: Bundle `$ref`s with `@scalar/json-magic` and check against the maintained `@readme/openapi-schemas`, instead of an in-house loader and vendored schemas. `loadSpec` and `runGenerateOpenapi` now return promises. Findings keep their AM44xx codes, files and lines. An anchor reference into another file is reported as AM4405 with a hint, and a relocated `$defs` reference is percent-encoded in `standaloneSchema`.
- 7fe229953: feat(openapi): new package that reads an OpenAPI spec

  - `loadSpec(path)` reads a local OpenAPI 3.0 or 3.1 spec (YAML or JSON), bundles local `$ref` files into one document, validates it against the official OpenAPI schemas, and upgrades 3.0 to the 3.1 model.
  - The returned `SpecHandle` lists operations, parameters, request bodies, responses and component schemas, and finds an operation by id.
  - Every finding carries a code (AM4401 to AM4409, AM4414) and the file, line and column it came from.

- 9248b0ddb: fix(openapi): work from `@autometa/autometa` alone, under Jest, and with `createSpec`

  - `autometa generate openapi` writes code that imports from `@autometa/autometa/openapi` when the project has `@autometa/autometa` installed (so a project with only that and a host package can compile and run it), and from `@autometa/openapi` otherwise, so a project that installs `@autometa/cli` and `@autometa/openapi` keeps working. `--check` makes the same choice. `generateOpenapi` and `runGenerateOpenapi` take a `runtimeImport` option for the package the files import from; with none they write `@autometa/openapi`, so standalone use is unchanged. Only folders generated in a project that has `@autometa/autometa` change: regenerate with `autometa generate openapi`, which rewrites the two import lines (`--check` reports the files as changed until you do).
  - `loadSpec` no longer fails under Jest with `ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING_FLAG`. The ES-module-only library that bundles a spec's files is now bundled into the package instead of loaded with a dynamic `import()`, so it loads the same on every host and every Node version the package supports.
  - `computeSpecHash(document)` is exported (and so from `@autometa/autometa/openapi`): the `sha256:` hash `loadSpec` gives a spec and `autometa coverage openapi` matches recorded calls on. `createSpec` computes it when it is not given a `hash`, so a project that builds its spec with `createSpec` from a document it reads itself needs no hashing code of its own.

- 0c7157b45: Attach an OpenAPI spec to an HTTP client and name the operation of each ledger record. `HTTP.create({ spec })` and `http.withSpec(spec)` give a client a spec (derived clients inherit it), and the ledger fills `spec`, `specHash`, `template`, `operationId` and `match` (`matched`, or `undocumented` when the spec has no such operation) in each exchange record, plus `ambiguous: true` when the match needed the tie-break between templates. A record still never holds the path that was requested, only the spec's template. Plugins see the spec as `exchange.spec`. `@autometa/http` takes any `HttpSpec` (`name`, `hash`, `match(method, path)`); it does not depend on `@autometa/openapi`.

  `@autometa/openapi`: a spec handle (`loadSpec`, `createSpec`) gains `match(method, path)`, and `createMatcher(operations, servers)` is exported. It matches a method and a path relative to the client's base URL: concrete paths first, then the template with the fewest parameter segments, then the longest literal prefix; the first `servers` path prefix is stripped; a query string is ignored.

### Patch Changes

- 8c26bb0f5: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/autometa` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- 7b863ac9b: Fixes the ES module build of `@autometa/autometa` failing to load under Playwright's loader with "Named export 'getPath' not found. The requested module '@jest/expect-utils' is a CommonJS module". These packages imported names from CommonJS dependencies (`@jest/expect-utils`, `jest-diff`, `jest-matcher-utils`, `closest-match`, `@babel/code-frame`, `esbuild`, `cli-highlight`, `yaml`), which Node resolves only for the names it can detect statically. They now read the names off the module namespace, which works under every loader and in the CommonJS build. `import { defineSuite } from "@autometa/autometa"` now works on every runner, Playwright included. `pnpm run verify:entrypoints` fails when a built ES module file imports a named export from a CommonJS-only dependency.
- 0c8261b34: The built files of every package now carry source maps that lead back to the right lines of the source. They were tens of lines off, because the shared build configuration ran Rollup over each bundle after esbuild (`treeshake: true`) and the maps Rollup wrote did not follow the code it moved. A code frame, the `Step definition file:line` of a failing step, a hook's call site and the stack of an error read from an installed package could name a neighbouring line. The build now leaves Rollup out (esbuild still drops what a bundle does not use) and shims `import.meta.url` in the `.cjs` files, so the output differs from before only in being a little larger (a few percent for most packages) and in the maps being correct. `@autometa/executor` and `@autometa/project` also find the tag-expression parser in the CommonJS build, where the package hands over its own `module.exports` as `default`.
- 6956ac7e2: Fix `$anchor` references across files. A `discriminator.mapping` value (or a `$ref`) such as `#cat`, written in a schema that is taken from another file, no longer loses its target when the file is dropped: the schema that declares the anchor is moved into `components.schemas` with it, and the reference points there. An anchor declared in an external file that is a whole OpenAPI document (under `components.schemas`) is now found. A `$ref` to an anchor in another file (`./models.yaml#cat`) is now supported, as the mapping value already was; an anchor the file does not declare is `AM4405`, naming the file.
- 4c2efd592: fix(openapi): generating no longer overwrites hand-written files, and config mistakes carry codes

  - `autometa generate openapi` stops with `AM4415` when a file it would write (`types.ts`, `index.ts`, `schemas.ts`, `spec.ts`) exists without the `@generated by autometa` line. Nothing is written for any spec in the run; `--check` reports the file too. `writeGenerated` throws the same `SpecError`, and `Drift` has a new `foreign` list.
  - Spec names that differ only by case (or trailing dots) are rejected with `AM4417`, in the config schema, after an environment merges, and in `runGenerateOpenapi`.
  - An environment that adds a spec without `source` fails with `AM4416`, naming the config file, exit code 2.
  - `autometa generate openapi` prints config warnings (`AM1004`, an ignored key) on stderr.

- 1688317d4: fix(openapi): schema bundling, model and generated types follow the specification more closely

  - Bundling: an alias that adds constraints (`Positive: { $ref: ./number.json, minimum: 1 }`) no longer stands for the file, so a plain reference to it keeps its meaning. `x-*` entries of `paths` and callbacks are data. `$anchor` references resolve. `discriminator.mapping` references move with the schemas they name. A property named `__proto__` survives. A literal `%` in a path round-trips through pointers.
  - Model: a path item that is a reference points its children at the target; declared `operationId`s are reserved before ids are derived, so acceptance does not depend on path order; a `description` beside a `$ref` is kept.
  - Validation: a rule broken only through `not` or `oneOf` is still reported; two `anyOf`s in an `allOf` each keep their message.
  - Standalone JSON Schema: a pointer below a component keeps its tail, schemas outside `components.schemas` are collected, property names such as `default` are walked, and component names such as `constructor` get a definition.
  - Generated types: `$ref` with sibling constraints is an intersection; `prefixItems` tuples follow `minItems`, `maxItems` and `items`.

- 09aae0fa0: Point `typesVersions` at the published `dist` declarations. They pointed at `src`, which is not published, so installed copies had no types under `moduleResolution: "node"`.
- Updated dependencies [8c26bb0f5]
- Updated dependencies [89999cbd2]
- Updated dependencies [5d7ccb7d4]
- Updated dependencies [0c8261b34]
- Updated dependencies [feb820939]
- Updated dependencies [5eb7f5b3e]
- Updated dependencies [606deadc7]
- Updated dependencies [7fceebdc9]
- Updated dependencies [09aae0fa0]
- Updated dependencies [7d190df36]
  - @autometa/errors@1.0.0-rc.3
