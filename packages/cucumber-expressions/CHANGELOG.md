# @autometa/cucumber-expressions

## 1.0.1

### Patch Changes

- 6b275fbba: A parameter type's RegExp keeps its `u` flag: `/\p{Lu}[\p{L} ]*/u` now matches accented names. An expression that names
  such a type is compiled with `u`. `i`, `m`, `g` and `y` were already refused by Cucumber, and the error now names the
  type. `s` and `v` are still ignored, now with the warning AM2541; 2.0 will refuse them.
  A pattern that an expression cannot use is the diagnostic AM2542, which says which step was being matched.

## 1.0.0

### Major Changes

- 606deadc7: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.
- 0454d5ee0: Remove the `autometaParameterTypes` preset and the `booleanParameterType`, `boolParameterType`, `dateParameterType`, `ordinalParameterType` and `textParameterType` definitions (D-100 item 11). They fed `CucumberRunner.builder().parameterTypes(...)`, which is gone, and no tree-shaped preset replaces them: paste the `defineParameterType` definitions you use onto the node that needs them. See the migration guide (`getting-started/migration-v1`, "If you wrote rc builder code").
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

- 2c80e858e: feat(cucumber-expressions): add opt-in `autometaParameterTypes` preset

  - New `autometaParameterTypes` export (`ParameterTypeDefinition[]`) with the v0 parameter types `boolean`, `bool`, `date`, `ordinal` and `text`, usable with `CucumberRunner.builder().parameterTypes(...)`.
  - The individual definitions (`booleanParameterType`, `boolParameterType`, `dateParameterType`, `ordinalParameterType`, `textParameterType`) are exported as well.
  - The v0 `primitive`, `any` and `unknown` types are intentionally not provided: `primitive` coerced ordinary words and guessed number formats, and `any`/`unknown` matched everything. Use `{int}`, `{float}`, `{string}`, `{word}`, `{date}`, `{boolean}` or a narrow custom parameter type instead.
  - Opt-in only: the default registry is unchanged.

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

- c341ae79b: Roll prerelease tag to rc.1+ for the v1 rewrite packages (rc2 drop).
- 041df415d: The doc comments of the `reset*` functions, `clearMaskNames` and `clearRunIdentity` now say they are not
  supported.
  Comments only: no behaviour changes.

## 1.0.0-rc.4

### Major Changes

- 606deadc7: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.
- 0454d5ee0: Remove the `autometaParameterTypes` preset and the `booleanParameterType`, `boolParameterType`, `dateParameterType`, `ordinalParameterType` and `textParameterType` definitions (D-100 item 11). They fed `CucumberRunner.builder().parameterTypes(...)`, which is gone, and no tree-shaped preset replaces them: paste the `defineParameterType` definitions you use onto the node that needs them. See the migration guide (`getting-started/migration-v1`, "If you wrote rc builder code").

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

- 041df415d: The doc comments of the `reset*` functions, `clearMaskNames` and `clearRunIdentity` now say they are not
  supported.
  Comments only: no behaviour changes.

## 1.0.0-rc.3

### Minor Changes

- 2c80e858: feat(cucumber-expressions): add opt-in `autometaParameterTypes` preset

  - New `autometaParameterTypes` export (`ParameterTypeDefinition[]`) with the v0 parameter types `boolean`, `bool`, `date`, `ordinal` and `text`, usable with `CucumberRunner.builder().parameterTypes(...)`.
  - The individual definitions (`booleanParameterType`, `boolParameterType`, `dateParameterType`, `ordinalParameterType`, `textParameterType`) are exported as well.
  - The v0 `primitive`, `any` and `unknown` types are intentionally not provided: `primitive` coerced ordinary words and guessed number formats, and `any`/`unknown` matched everything. Use `{int}`, `{float}`, `{string}`, `{word}`, `{date}`, `{boolean}` or a narrow custom parameter type instead.
  - Opt-in only: the default registry is unchanged.

### Patch Changes

- Updated dependencies [e1eadf54]
- Updated dependencies [88030102]
  - @autometa/overloaded@1.0.0-rc.2
  - @autometa/types@1.0.0-rc.2
  - @autometa/datetime@1.0.0-rc.3

## 1.0.0-rc.2

### Patch Changes

- Updated dependencies [194871e0]
  - @autometa/errors@1.0.0-rc.2
  - @autometa/app@1.0.0-rc.2
  - @autometa/asserters@1.0.0-rc.2
  - @autometa/datetime@1.0.0-rc.2

## 1.0.0-rc.1

### Patch Changes

- Roll prerelease tag to rc.1+ for the v1 rewrite packages (rc2 drop).
- Updated dependencies
  - @autometa/app@1.0.0-rc.1
  - @autometa/asserters@1.0.0-rc.1
  - @autometa/datetime@1.0.0-rc.1
  - @autometa/errors@1.0.0-rc.1
  - @autometa/overloaded@1.0.0-rc.1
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
  - @autometa/app@1.0.0-rc.0
  - @autometa/asserters@1.0.0-rc.0
  - @autometa/datetime@1.0.0-rc.0
  - @autometa/errors@1.0.0-rc.0
  - @autometa/overloaded@1.0.0-rc.0
  - @autometa/types@1.0.0-rc.0

## 0.4.4

### Patch Changes

- @autometa/app@0.4.2

## 0.4.3

### Patch Changes

- Updated dependencies [da669a3]
  - @autometa/app@0.4.1

## 0.4.2

### Patch Changes

- Updated dependencies [7440e9f]
  - @autometa/app@0.4.0

## 0.4.1

### Patch Changes

- Updated dependencies [1d3f84e]
  - @autometa/app@0.3.5

## 0.4.0

### Minor Changes

- 884c9dd: Add support to access App instance from cucumber expression transformer

## 0.3.11

### Patch Changes

- Updated dependencies [3fe2ad4]
  - @autometa/errors@0.2.2
  - @autometa/asserters@0.1.8
  - @autometa/datetime@0.1.16

## 0.3.10

### Patch Changes

- Updated dependencies [3493bb6]
  - @autometa/errors@0.2.1
  - @autometa/asserters@0.1.7
  - @autometa/datetime@0.1.15

## 0.3.9

### Patch Changes

- Updated dependencies [0c070cb]
  - @autometa/asserters@0.1.6
  - @autometa/datetime@0.1.14

## 0.3.8

### Patch Changes

- Updated dependencies [6fe8f64]
  - @autometa/datetime@0.1.13

## 0.3.7

### Patch Changes

- Updated dependencies [b5ce008]
  - @autometa/errors@0.2.0
  - @autometa/asserters@0.1.5
  - @autometa/datetime@0.1.12

## 0.3.6

### Patch Changes

- 04ed85d: feat: added HTP client based on axios
- Updated dependencies [04ed85d]
  - @autometa/overloaded@0.3.2
  - @autometa/asserters@0.1.4
  - @autometa/datetime@0.1.11
  - @autometa/errors@0.1.4

## 0.3.5

### Patch Changes

- 020b205: Fix: strings like 'abc123' parsed as numbers in expressions

## 0.3.4

### Patch Changes

- bc3d616: fix: update primitive constructor initialization

## 0.3.3

### Patch Changes

- f8b311e: Fix: Boolean expressions incorrectly parsed

## 0.3.2

### Patch Changes

- Updated dependencies [6dd05a6]
  - @autometa/datetime@0.1.10

## 0.3.1

### Patch Changes

- 4ee4e99: Fixes strings like 'abc2bd' being parsed as NaN in `primitive` expression type. Not supports comma and decimal delimters (EU, US respectively

## 0.3.0

### Minor Changes

- 329c6b8: Fix: asJson missing from new tables, 'missing' missing from primitive regex's

## 0.2.2

### Patch Changes

- Release Bump
- Updated dependencies
  - @autometa/datetime@0.1.9

## 0.2.1

### Patch Changes

- @autometa/datetime@0.1.8

## 0.2.0

### Minor Changes

- 51d88780: Feat: Add Async Test Event support to new runner

## 0.1.10

### Patch Changes

- 5b44aa88: Fix: miscalculated Levenshtein distance when comparing a gherkin step literal to a cucumber expression with a string expression

## 0.1.9

### Patch Changes

- 4af1139a: Fix: fuzzy search for step names prints malformed strings

## 0.1.8

### Patch Changes

- 4bbb87e4: Fix: step search returns literal strings instead of expressions when no exact match is found

## 0.1.7

### Patch Changes

- 53f958e1: Fix: steps not executing onStepEnded event when an error was thrown
- Updated dependencies [53f958e1]
  - @autometa/asserters@0.1.3
  - @autometa/datetime@0.1.7
  - @autometa/errors@0.1.3
  - @autometa/types@0.4.1

## 0.1.6

### Patch Changes

- Updated dependencies [12bd4b1e]
  - @autometa/errors@0.1.2
  - @autometa/asserters@0.1.2
  - @autometa/datetime@0.1.6

## 0.1.5

### Patch Changes

- Updated dependencies [e243e8b4]
  - @autometa/overloaded@0.3.1
  - @autometa/datetime@0.1.5

## 0.1.4

### Patch Changes

- @autometa/datetime@0.1.4

## 0.1.3

### Patch Changes

- Updated dependencies [e8f02f3a]
  - @autometa/errors@0.1.1
  - @autometa/datetime@0.1.3
  - @autometa/asserters@0.1.1

## 0.1.2

### Patch Changes

- Updated dependencies [a50e99e]
  - @autometa/datetime@0.1.2

## 0.1.1

### Patch Changes

- Updated dependencies [bf23fc4]
  - @autometa/datetime@0.1.1

## 0.1.0

### Minor Changes

- 554b77e: Releasing packages

### Patch Changes

- Updated dependencies [554b77e]
  - @autometa/overloaded@0.3.0
  - @autometa/asserters@0.1.0
  - @autometa/datetime@0.1.0
  - @autometa/errors@0.1.0
  - @autometa/types@0.4.0
