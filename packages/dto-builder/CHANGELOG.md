# @autometa/dto-builder

## 1.0.0-rc.4

### Major Changes

- 606deadc7: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.

### Minor Changes

- f97227269: The `DTO.value`, `DTO.factory`, `DTO.dto`, `DTO.date`, `Property` and `DefaultValueDecorators` field decorators now work as standard (TC39, TypeScript 5.2+) decorators, so `@autometa/dto-builder` no longer needs `experimentalDecorators`. Defaults are recorded on `context.metadata`, and importing the package defines `Symbol.metadata` where the runtime lacks it. Projects that still compile with `experimentalDecorators: true` keep working unchanged, because the decorators detect how they are called, and `DtoBuilder.forClass(Ctor, { defaults })` remains the decorator-free option. Static fields, private fields, methods and accessors now throw a `DtoDecoratorError` (a `TypeError`) naming the member, with the stable code `AUTOMETA_DTO_UNSUPPORTED_DECORATOR_TARGET`; a toolchain that passes no `context.metadata` throws it with `AUTOMETA_DTO_DECORATOR_METADATA_MISSING`. The decorators' types are now overloaded (`DefaultValueDecorator`) instead of `PropertyDecorator`, and `FieldDecoratorContext` is exported. This lets the class-based step package use standard decorators without conflicting with dto-builder.

### Patch Changes

- 8c26bb0f5: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/core` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- Updated dependencies [8c26bb0f5]
- Updated dependencies [606deadc7]
  - @autometa/injection@1.0.0-rc.3
  - @autometa/types@1.0.0-rc.3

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
