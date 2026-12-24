# @autometa/dto-builder

## 1.0.0

### Major Changes

- 30858f253: refactor(errors)!: the descriptive `AUTOMETA_*` codes become `AM` codes (D-115)

  There is one family of codes now. Each descriptive code took the number the error-code reference had planned for it, and the warnings keep their text:

  | Old code                                                           | New code                          | Package     |
  | ------------------------------------------------------------------ | --------------------------------- | ----------- |
  | `AUTOMETA_INVALID_DURATION`                                        | `AM1007`                          | executor    |
  | `AUTOMETA_DEPRECATED_TAG_FAILING`, `AUTOMETA_DEPRECATED_TAG_FAILS` | `AM2402` (one code for both tags) | executor    |
  | `AUTOMETA_LISTENER_FAILED`                                         | `AM3101`                          | events      |
  | `AUTOMETA_SKIPPED_EVENTS_FAILED`                                   | `AM3102`                          | executor    |
  | `AUTOMETA_COLLECTION_REPORT_FAILED`                                | `AM3103`                          | cli         |
  | `AUTOMETA_MESSAGES_FEATURE_UNREADABLE`                             | `AM3105`                          | messages    |
  | `AUTOMETA_MESSAGES_FINISH_FAILED`                                  | `AM3106`                          | messages    |
  | `AUTOMETA_DTO_UNSUPPORTED_DECORATOR_TARGET`                        | `AM3201`                          | dto-builder |
  | `AUTOMETA_DTO_DECORATOR_METADATA_MISSING`                          | `AM3202`                          | dto-builder |

  Breaking:

  - A suite that matches an old code (`error.code`, the `code` of a Node warning, the text of a warning) matches the new one. The exported constants (`LISTENER_FAILED_WARNING_CODE`, `SKIPPED_EVENTS_FAILED_CODE`, `COLLECTION_REPORT_FAILED_CODE`, `FEATURE_UNREADABLE_WARNING_CODE`, `FINISH_FAILED_WARNING_CODE`) hold the new codes. The old sections stay in the error-code reference as retired, each pointing at its new code.
  - `InvalidDurationError` (executor) and `DtoDecoratorError` (dto-builder) extend `DiagnosticError`, so they are no longer `TypeError`s, and their messages start with the code: `AM1007: Timeout "30sec" ... is not a duration`, `AM3201: DTO default decorators ...`. Catch them with `isDiagnosticError` and `error.code`, or `instanceof` the class. `@autometa/dto-builder` depends on `@autometa/errors` now.
  - `AM4416` and `AM4417` (config, project) are `DiagnosticError`s with exit code 2: the message is `AM4416: openapi.specs.a has no "source". ...` where it was `AM4416 openapi.specs.a has no "source". ...`, and the CLI prints `AM4416 error: ...` and the `See` line.

- 8db26072e: feat(dto-builder)!: the 1.0 builder: `Builder.of`, `with`, `edit`, `build`

  `@autometa/dto-builder` is replaced, not trimmed. The defaults are one whole valid value, written once as data, and a scenario states what differs:

  ```ts
  import { Builder } from "@autometa/autometa";

  class OrderBuilder extends Builder.of<Order>({
    id: () => nextOrderId(),
    customer: "Ada",
    status: "open",
    lines: [{ sku: "tea", qty: 1 }],
  }) {
    paid() {
      return this.with({ status: "paid" });
    }
    line(sku: string) {
      return this.edit((order) => {
        order.lines.push({ sku, qty: 1 });
      });
    }
  }

  new OrderBuilder().paid().line("scone").build();
  ```

  - `Builder.of<T>(defaults)` returns a class. A missing required field, an unknown field and a wrong value are compile errors. A function default is a supplier that runs once for each builder. `new X(seed)` lays a `Partial<T>` over the defaults.
  - `with(overrides)` replaces fields shallowly. `edit((draft) => ...)` changes a copy in plain JavaScript, with `readonly` removed at every depth. Both return a new builder of the same class, so a subclass keeps its variant methods.
  - `build()` is synchronous and returns plain data, a fresh copy each call.
  - `T` must be plain data (records, arrays, `Map`, `Set`, `Date`, `RegExp`, primitives, typed arrays and `DataView` over ordinary buffers, and `Error` with its `cause`): a function-valued field at any depth is a compile error, and one walk refuses anything else at run time, naming the path. `with`, `edit` and `build` are reserved names for a subclass.

  Breaking, with no shim and no deprecation: `DtoBuilder`, `forInterface`, `forClass`, the proxy accessors (`.name("x")`), the array editor, `set`, `update`, `append`, `merge`, `assign`, `attach`, `get`, `derive`, `extend({ methods, validator })`, validators and `skipValidation`, `MaybePromise` builds, `buildSync`, `default`, `defaultSync` and `fromRaw` are removed, and so are the decorators (`DTO.*`, `Property`, `DefaultValueDecorators`, `DtoDecoratorError`), and with them a built class instance. The result is plain data: a suite that wants a class instance or a validated value passes `build()` to its constructor or schema. Importing the package no longer defines `Symbol.metadata`, and the package no longer depends on `@autometa/types`. `AM3201` and `AM3202` are retired, and five codes are new: `AM3203` (the defaults hold a value that cannot be copied), `AM3204` (a seed, override, supplier or edit does), `AM3205` (a subclass declares an instance field) and `AM3206` (a subclass constructor does not pass its argument to `super`), and `AM3207` (the defaults are not one plain object, for instance an array).

  [The builder of 1.0](https://bendat.github.io/autometa/docs/migrating/from-autometa-v0#the-builder-of-10) maps each old call to its replacement, and [Builder](https://bendat.github.io/autometa/docs/reference/api/dto-builder) is the reference.

- 606deadc7: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.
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

- c76f2fcad: Add `buildSync(options?)` (and `factory.defaultSync(options?)`), which return `T` synchronously and throw a clear `TypeError` if a validator or default factory is asynchronous. Fluent builder methods (`set`, `assign`, `append`, property setters, `derive`, ...) now return a builder type that retains the custom methods added with `extend({ methods })`, `this` inside those methods is now typed as the builder, and `extend({ methods })` now infers the method types (previously they were inferred as `never`).

### Patch Changes

- 8c26bb0f5: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/autometa` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- 0c8261b34: The built files of every package now carry source maps that lead back to the right lines of the source. They were tens of lines off, because the shared build configuration ran Rollup over each bundle after esbuild (`treeshake: true`) and the maps Rollup wrote did not follow the code it moved. A code frame, the `Step definition file:line` of a failing step, a hook's call site and the stack of an error read from an installed package could name a neighbouring line. The build now leaves Rollup out (esbuild still drops what a bundle does not use) and shims `import.meta.url` in the `.cjs` files, so the output differs from before only in being a little larger (a few percent for most packages) and in the maps being correct. `@autometa/executor` and `@autometa/project` also find the tag-expression parser in the CommonJS build, where the package hands over its own `module.exports` as `default`.
- 8ededb1ed: Drops what 1.0 does not need.

  `@autometa/app`, `@autometa/overloaded`, `@autometa/file-proxies` and `@autometa/fixture-proxies` are removed from the repository and are not part of 1.0. Nothing in Autometa imported them, and the suite tree replaces what they did: [Packages that are gone in 1.0](https://bendat.github.io/autometa/docs/migrating/from-autometa-v0#packages-that-are-gone-in-10) says what to use for each. The published versions stay on npm.

  Dependencies a package listed and never imported are gone, so a project installs less:

  - `@autometa/assertions`: `@autometa/cucumber-expressions`, `@autometa/injection`, `@autometa/scopes`, `@cucumber/cucumber-expressions` and `tslib`.
  - `@autometa/cucumber-expressions`: `@autometa/app`, `@autometa/asserters`, `@autometa/datetime`, `@autometa/errors`, `@autometa/overloaded`, `@autometa/types`, `colorette`, `diff` and `luxon`.
  - `@autometa/dto-builder`: `@autometa/injection`, `any-date-parser`, `class-validator` and `closest-match`.
  - `@autometa/cli`: `@autometa/coordinator` and `@babel/code-frame`. `@autometa/scopes` and `@autometa/test-builder` are used only by its tests, so they are development dependencies.
  - `@autometa/http`: `url-join-ts`.
  - `@autometa/runner`: `tslib`, which only its type-check needs, is a development dependency.

  Unused code is gone too: four empty or example-only files of `@autometa/gherkin` that no build or import reached, and helpers nothing called (`toBuilderConfig` and `getDecoratorDefaults` in `@autometa/dto-builder`, `NO_QUARANTINE` in `@autometa/executor`, and `isKnownBuiltInMarker` in `@autometa/http`). None was exported from a package's entry.

- c474033c3: The package now ships its MIT LICENSE file. Every package's licence notice now carries its copyright year.
- c341ae79b: Roll prerelease tag to rc.1+ for the v1 rewrite packages (rc2 drop).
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

## 1.0.0-rc.4

### Major Changes

- 30858f253: refactor(errors)!: the descriptive `AUTOMETA_*` codes become `AM` codes (D-115)

  There is one family of codes now. Each descriptive code took the number the error-code reference had planned for it, and the warnings keep their text:

  | Old code                                                           | New code                          | Package     |
  | ------------------------------------------------------------------ | --------------------------------- | ----------- |
  | `AUTOMETA_INVALID_DURATION`                                        | `AM1007`                          | executor    |
  | `AUTOMETA_DEPRECATED_TAG_FAILING`, `AUTOMETA_DEPRECATED_TAG_FAILS` | `AM2402` (one code for both tags) | executor    |
  | `AUTOMETA_LISTENER_FAILED`                                         | `AM3101`                          | events      |
  | `AUTOMETA_SKIPPED_EVENTS_FAILED`                                   | `AM3102`                          | executor    |
  | `AUTOMETA_COLLECTION_REPORT_FAILED`                                | `AM3103`                          | cli         |
  | `AUTOMETA_MESSAGES_FEATURE_UNREADABLE`                             | `AM3105`                          | messages    |
  | `AUTOMETA_MESSAGES_FINISH_FAILED`                                  | `AM3106`                          | messages    |
  | `AUTOMETA_DTO_UNSUPPORTED_DECORATOR_TARGET`                        | `AM3201`                          | dto-builder |
  | `AUTOMETA_DTO_DECORATOR_METADATA_MISSING`                          | `AM3202`                          | dto-builder |

  Breaking:

  - A suite that matches an old code (`error.code`, the `code` of a Node warning, the text of a warning) matches the new one. The exported constants (`LISTENER_FAILED_WARNING_CODE`, `SKIPPED_EVENTS_FAILED_CODE`, `COLLECTION_REPORT_FAILED_CODE`, `FEATURE_UNREADABLE_WARNING_CODE`, `FINISH_FAILED_WARNING_CODE`) hold the new codes. The old sections stay in the error-code reference as retired, each pointing at its new code.
  - `InvalidDurationError` (executor) and `DtoDecoratorError` (dto-builder) extend `DiagnosticError`, so they are no longer `TypeError`s, and their messages start with the code: `AM1007: Timeout "30sec" ... is not a duration`, `AM3201: DTO default decorators ...`. Catch them with `isDiagnosticError` and `error.code`, or `instanceof` the class. `@autometa/dto-builder` depends on `@autometa/errors` now.
  - `AM4416` and `AM4417` (config, project) are `DiagnosticError`s with exit code 2: the message is `AM4416: openapi.specs.a has no "source". ...` where it was `AM4416 openapi.specs.a has no "source". ...`, and the CLI prints `AM4416 error: ...` and the `See` line.

- 8db26072e: feat(dto-builder)!: the 1.0 builder: `Builder.of`, `with`, `edit`, `build`

  `@autometa/dto-builder` is replaced, not trimmed. The defaults are one whole valid value, written once as data, and a scenario states what differs:

  ```ts
  import { Builder } from "@autometa/autometa";

  class OrderBuilder extends Builder.of<Order>({
    id: () => nextOrderId(),
    customer: "Ada",
    status: "open",
    lines: [{ sku: "tea", qty: 1 }],
  }) {
    paid() {
      return this.with({ status: "paid" });
    }
    line(sku: string) {
      return this.edit((order) => {
        order.lines.push({ sku, qty: 1 });
      });
    }
  }

  new OrderBuilder().paid().line("scone").build();
  ```

  - `Builder.of<T>(defaults)` returns a class. A missing required field, an unknown field and a wrong value are compile errors. A function default is a supplier that runs once for each builder. `new X(seed)` lays a `Partial<T>` over the defaults.
  - `with(overrides)` replaces fields shallowly. `edit((draft) => ...)` changes a copy in plain JavaScript, with `readonly` removed at every depth. Both return a new builder of the same class, so a subclass keeps its variant methods.
  - `build()` is synchronous and returns plain data, a fresh copy each call.
  - `T` must be plain data (records, arrays, `Map`, `Set`, `Date`, `RegExp`, primitives, typed arrays and `DataView` over ordinary buffers, and `Error` with its `cause`): a function-valued field at any depth is a compile error, and one walk refuses anything else at run time, naming the path. `with`, `edit` and `build` are reserved names for a subclass.

  Breaking, with no shim and no deprecation: `DtoBuilder`, `forInterface`, `forClass`, the proxy accessors (`.name("x")`), the array editor, `set`, `update`, `append`, `merge`, `assign`, `attach`, `get`, `derive`, `extend({ methods, validator })`, validators and `skipValidation`, `MaybePromise` builds, `buildSync`, `default`, `defaultSync` and `fromRaw` are removed, and so are the decorators (`DTO.*`, `Property`, `DefaultValueDecorators`, `DtoDecoratorError`), and with them a built class instance. The result is plain data: a suite that wants a class instance or a validated value passes `build()` to its constructor or schema. Importing the package no longer defines `Symbol.metadata`, and the package no longer depends on `@autometa/types`. `AM3201` and `AM3202` are retired, and five codes are new: `AM3203` (the defaults hold a value that cannot be copied), `AM3204` (a seed, override, supplier or edit does), `AM3205` (a subclass declares an instance field) and `AM3206` (a subclass constructor does not pass its argument to `super`), and `AM3207` (the defaults are not one plain object, for instance an array).

  [The builder of 1.0](https://bendat.github.io/autometa/docs/migrating/from-autometa-v0#the-builder-of-10) maps each old call to its replacement, and [Builder](https://bendat.github.io/autometa/docs/reference/api/dto-builder) is the reference.

- 606deadc7: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.

### Patch Changes

- 8c26bb0f5: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/autometa` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- 0c8261b34: The built files of every package now carry source maps that lead back to the right lines of the source. They were tens of lines off, because the shared build configuration ran Rollup over each bundle after esbuild (`treeshake: true`) and the maps Rollup wrote did not follow the code it moved. A code frame, the `Step definition file:line` of a failing step, a hook's call site and the stack of an error read from an installed package could name a neighbouring line. The build now leaves Rollup out (esbuild still drops what a bundle does not use) and shims `import.meta.url` in the `.cjs` files, so the output differs from before only in being a little larger (a few percent for most packages) and in the maps being correct. `@autometa/executor` and `@autometa/project` also find the tag-expression parser in the CommonJS build, where the package hands over its own `module.exports` as `default`.
- 8ededb1ed: Drops what 1.0 does not need.

  `@autometa/app`, `@autometa/overloaded`, `@autometa/file-proxies` and `@autometa/fixture-proxies` are removed from the repository and are not part of 1.0. Nothing in Autometa imported them, and the suite tree replaces what they did: [Packages that are gone in 1.0](https://bendat.github.io/autometa/docs/migrating/from-autometa-v0#packages-that-are-gone-in-10) says what to use for each. The published versions stay on npm.

  Dependencies a package listed and never imported are gone, so a project installs less:

  - `@autometa/assertions`: `@autometa/cucumber-expressions`, `@autometa/injection`, `@autometa/scopes`, `@cucumber/cucumber-expressions` and `tslib`.
  - `@autometa/cucumber-expressions`: `@autometa/app`, `@autometa/asserters`, `@autometa/datetime`, `@autometa/errors`, `@autometa/overloaded`, `@autometa/types`, `colorette`, `diff` and `luxon`.
  - `@autometa/dto-builder`: `@autometa/injection`, `any-date-parser`, `class-validator` and `closest-match`.
  - `@autometa/cli`: `@autometa/coordinator` and `@babel/code-frame`. `@autometa/scopes` and `@autometa/test-builder` are used only by its tests, so they are development dependencies.
  - `@autometa/http`: `url-join-ts`.
  - `@autometa/runner`: `tslib`, which only its type-check needs, is a development dependency.

  Unused code is gone too: four empty or example-only files of `@autometa/gherkin` that no build or import reached, and helpers nothing called (`toBuilderConfig` and `getDecoratorDefaults` in `@autometa/dto-builder`, `NO_QUARANTINE` in `@autometa/executor`, and `isKnownBuiltInMarker` in `@autometa/http`). None was exported from a package's entry.

- c474033c3: The package now ships its MIT LICENSE file. Every package's licence notice now carries its copyright year.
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

## 1.0.0-rc.3

### Minor Changes

- c76f2fca: Add `buildSync(options?)` (and `factory.defaultSync(options?)`), which return `T` synchronously and throw a clear `TypeError` if a validator or default factory is asynchronous. Fluent builder methods (`set`, `assign`, `append`, property setters, `derive`, ...) now return a builder type that retains the custom methods added with `extend({ methods })`, `this` inside those methods is now typed as the builder, and `extend({ methods })` now infers the method types (previously they were inferred as `never`).

### Patch Changes

- Updated dependencies [e1eadf54]
  - @autometa/types@1.0.0-rc.2

## 1.0.0-rc.2

### Patch Changes

- Updated dependencies [194871e0]
  - @autometa/injection@1.0.0-rc.2

## 1.0.0-rc.1

### Patch Changes

- Roll prerelease tag to rc.1+ for the v1 rewrite packages (rc2 drop).
- Updated dependencies
  - @autometa/injection@1.0.0-rc.1
  - @autometa/types@1.0.0-rc.1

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

### Patch Changes

- Updated dependencies [39896e93]
  - @autometa/injection@1.0.0-rc.0
  - @autometa/types@1.0.0-rc.0

> Legacy changelog retained from the original `libraries/dto-builder` package.

## 0.13.11

### Patch Changes

- Updated dependencies [8df323c]
  - @autometa/injection@0.1.5

## 0.13.10

### Patch Changes

- Updated dependencies [da669a3]
  - @autometa/injection@0.1.4

## 0.13.9

### Patch Changes

- 603d0d0: fix(dto-builder): default values where being cached within the builder

## 0.13.8

### Patch Changes

- Updated dependencies [2aee2a4]
  - @autometa/injection@0.1.3

## 0.13.7

### Patch Changes

- 536004e: fix: injection errors and http client hooks

  - The new dependency injection library sometimes returned class prototypes instead of class instances due to inconsistent caching of decorated types.
  - HTTP client hooks were not executing when certain builder methods were called.

- Updated dependencies [536004e]
  - @autometa/injection@0.1.2

## 0.13.6

### Patch Changes

- cccedea: fix(http): dynamic headers not deriving and resolving correctly

## 0.13.5

### Patch Changes

- db87a56: fix(dto-builder): expose 'ClsBuilder' type

## 0.13.4

### Patch Changes

- ae7e34f: fix(dto-builder): allow custom properties and symbols on builders

## 0.13.3

### Patch Changes

- manual release

## 0.13.2

### Patch Changes

- manually releasing new version

## 0.13.1

### Patch Changes

- 95512a3: fix(dto-builder): default dto properties are not enumerable

## 0.13.0

### Minor Changes

- 7e9d2bc: feat: Table Documents

  Introduces a new way of handling tables which are horizontal (HTable) or vertical (VTable) which maps the headers of a table to an object properties, defined using a class.

  [docs](https://bendat.github.io/autometa/docs/cucumber/test_runner/datatables#table-documents)

## 0.12.0

### Minor Changes

- d563916: feat: replace 'reflect-metadata' with custom solution

### Patch Changes

- Updated dependencies [d563916]
  - @autometa/injection@0.1.1

## 0.11.1

### Patch Changes

- 4f7d4d0: fix: class-validator dependency missing

## 0.11.0

### Minor Changes

- 8f116d9: feat: access tracker and error catching proxies on fixtures

## 0.10.1

### Patch Changes

- 04ed85d: feat: added HTTP client based on axios

## 0.10.0

### Minor Changes

- 554b77e: Releasing packages

## 0.9.4

### Patch Changes

- 8ad0f1f: Feature: 'append" method, similar to "assign" but works with array values

## 0.9.3

### Patch Changes

- b3edef2: Fix: class-validator should be an optional dependency

## 0.9.2

### Patch Changes

- 6a4a9ac: Swapped project type to "composite", unified build system for most projects
- Updated dependencies [6a4a9ac]
  - @autometa/types@0.3.1

## 0.9.1

### Patch Changes

- Updated dependencies [b48f577]
  - @autometa/types@0.3.0

## 0.9.0

### Minor Changes

- a874510: Builder methods can now retrieve the underlying value with the `.value` property

## 0.8.0

### Minor Changes

- 064b589: Added an "assign" method for to assign properties from dynamic strings

## 0.7.1

### Patch Changes

- cfc35f4: Update build systems on packages to use tsup
- Updated dependencies [cfc35f4]
  - @autometa/types@0.2.1

## 0.7.0

### Minor Changes

- 0a27508: Created "gherkin" package to help split up cucumber-runner

### Patch Changes

- Updated dependencies [0a27508]
  - @autometa/types@0.2.0

## 0.6.0

### Minor Changes

- 83bd517: Created "gherkin" package to help split up cucumber-runner

## 0.5.5

### Patch Changes

- 4fdd04a: Removed call to vitest and commented out code

## 0.5.4

### Patch Changes

- 113d6cd: Readme fix

## 0.5.3

### Patch Changes

- 8ce46c5: Added code generator for runner

## 0.5.2

### Patch Changes

- 621ec9a: Added 'status-code' library

## 0.5.1

### Patch Changes

- 0ec20e7: Properties with no default value will no longer be assigned as undefined, and will the keys will not exist on the dto class object
- f7c581f: Fixed typo in docs

## 0.5.0

### Minor Changes

- f892a6b: Builders can now construct DTOs from raw objects

## 0.4.0

### Minor Changes

- bb7d90b: Added support for default values and nested DTO types

## 0.3.0

### Minor Changes

- 754baeb: Added Allure Report integration

  Backgrounds now work

## 0.2.1

### Patch Changes

- 914a820: Updated readme.md

## 0.2.0

### Minor Changes

- 4049400: Added 'Subscribers' to listen to test events

## 0.1.1

### Patch Changes

- 578823f: Fixed issue with missing readmes

## 0.1.0

### Minor Changes

- c514b41: Added cucumber runner, markdown parser, dto builder
