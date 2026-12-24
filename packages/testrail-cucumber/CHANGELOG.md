# @autometa/testrail-cucumber

## 1.0.0

### Major Changes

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

- 76a45c2bb: ### @autometa/events

  - Add `currentScope`, `docstring`, and `table` fields to `EventEnvelope` for richer listener context
  - `currentScope: ExecutionScope` is derived from the event type (feature, scenario, step, etc.)
  - `docstring?: EnvelopeDocstring` contains the step's docstring content and optional mediaType
  - `table?: readonly (readonly string[])[]` contains the step's data table as a 2D array
  - Refactor `EventDispatcher.dispatch()` to accept `DispatchContext` instead of a plain tags array

  ### @autometa/testrail-cucumber

  - Add `login` command to store TestRail credentials securely on the user's device
  - Add `logout` command to remove stored credentials
  - Add `set-url` command to update the stored URL without re-entering credentials
  - Add `set-project` command to update the default project ID without re-entering credentials
  - Stored credentials are used automatically when CLI flags are omitted

- 543dfc693: bug fixes in testrails, default interactive mode, better write backs and config

### Patch Changes

- 8c26bb0f5: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/autometa` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- 0c8261b34: The built files of every package now carry source maps that lead back to the right lines of the source. They were tens of lines off, because the shared build configuration ran Rollup over each bundle after esbuild (`treeshake: true`) and the maps Rollup wrote did not follow the code it moved. A code frame, the `Step definition file:line` of a failing step, a hook's call site and the stack of an error read from an installed package could name a neighbouring line. The build now leaves Rollup out (esbuild still drops what a bundle does not use) and shims `import.meta.url` in the `.cjs` files, so the output differs from before only in being a little larger (a few percent for most packages) and in the maps being correct. `@autometa/executor` and `@autometa/project` also find the tag-expression parser in the CommonJS build, where the package hands over its own `module.exports` as `default`.
- 897d8a142: Doc comments no longer cut an editor hover or the API reference short at a tag name. A tag name written in a comment, such as an `@` in a tag expression, is now in its own code span, so the description reads in full. Only comment text changed; no behaviour changes.
- c474033c3: The package now ships its MIT LICENSE file. Every package's licence notice now carries its copyright year.
- c341ae79b: Roll prerelease tag to rc.1+ for the v1 rewrite packages (rc2 drop).
- 543dfc693: ### Bug Fixes

  - **Fixed duplicate test case creation**: When using `outlineIs=section` + `exampleIs=section`, existing row cases in nested sections (outline → example → rows) are now properly matched. Previously, cases were only searched in the feature section and direct children, causing new cases to be created on each sync.

  - **Fixed inline tag placement adding duplicate columns**: The `exampleCaseTagPlacement=inline` mode now properly updates existing `testrail case` columns instead of appending additional columns on each run.

  - **Fixed indentation preservation**: Table rows now preserve their leading whitespace when updating inline case tags.

  ### Features

  - **Added automatic Gherkin formatting**: Feature files are now formatted using `@cucumber/gherkin-utils` after tag writeback, ensuring consistent indentation and aligned table columns.

  - **Exported `formatFeatureFile` function**: The new formatter is available for programmatic use.

- 88baf72cf: Update to `@cucumber/gherkin` 43, `@cucumber/messages` 35 and `@cucumber/gherkin-utils` 13. These packages are ESM-only, so they are bundled into the library and the `testrail-cucumber` bin, which keeps the CommonJS entry points loadable on Node releases that cannot `require()` an ES module.

## 1.0.0-rc.3

### Major Changes

- 606deadc7: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.

### Patch Changes

- 8c26bb0f5: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/autometa` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- 0c8261b34: The built files of every package now carry source maps that lead back to the right lines of the source. They were tens of lines off, because the shared build configuration ran Rollup over each bundle after esbuild (`treeshake: true`) and the maps Rollup wrote did not follow the code it moved. A code frame, the `Step definition file:line` of a failing step, a hook's call site and the stack of an error read from an installed package could name a neighbouring line. The build now leaves Rollup out (esbuild still drops what a bundle does not use) and shims `import.meta.url` in the `.cjs` files, so the output differs from before only in being a little larger (a few percent for most packages) and in the maps being correct. `@autometa/executor` and `@autometa/project` also find the tag-expression parser in the CommonJS build, where the package hands over its own `module.exports` as `default`.
- 897d8a142: Doc comments no longer cut an editor hover or the API reference short at a tag name. A tag name written in a comment, such as an `@` in a tag expression, is now in its own code span, so the description reads in full. Only comment text changed; no behaviour changes.
- c474033c3: The package now ships its MIT LICENSE file. Every package's licence notice now carries its copyright year.
- 88baf72cf: Update to `@cucumber/gherkin` 43, `@cucumber/messages` 35 and `@cucumber/gherkin-utils` 13. These packages are ESM-only, so they are bundled into the library and the `testrail-cucumber` bin, which keeps the CommonJS entry points loadable on Node releases that cannot `require()` an ES module.

## 1.0.0-rc.2

### Minor Changes

- 76a45c2b: ### @autometa/events

  - Add `currentScope`, `docstring`, and `table` fields to `EventEnvelope` for richer listener context
  - `currentScope: ExecutionScope` is derived from the event type (feature, scenario, step, etc.)
  - `docstring?: EnvelopeDocstring` contains the step's docstring content and optional mediaType
  - `table?: readonly (readonly string[])[]` contains the step's data table as a 2D array
  - Refactor `EventDispatcher.dispatch()` to accept `DispatchContext` instead of a plain tags array

  ### @autometa/testrail-cucumber

  - Add `login` command to store TestRail credentials securely on the user's device
  - Add `logout` command to remove stored credentials
  - Add `set-url` command to update the stored URL without re-entering credentials
  - Add `set-project` command to update the default project ID without re-entering credentials
  - Stored credentials are used automatically when CLI flags are omitted

- 543dfc69: bug fixes in testrails, default interactive mode, better write backs and config

### Patch Changes

- 543dfc69: ### Bug Fixes

  - **Fixed duplicate test case creation**: When using `outlineIs=section` + `exampleIs=section`, existing row cases in nested sections (outline → example → rows) are now properly matched. Previously, cases were only searched in the feature section and direct children, causing new cases to be created on each sync.

  - **Fixed inline tag placement adding duplicate columns**: The `exampleCaseTagPlacement=inline` mode now properly updates existing `testrail case` columns instead of appending additional columns on each run.

  - **Fixed indentation preservation**: Table rows now preserve their leading whitespace when updating inline case tags.

  ### Features

  - **Added automatic Gherkin formatting**: Feature files are now formatted using `@cucumber/gherkin-utils` after tag writeback, ensuring consistent indentation and aligned table columns.

  - **Exported `formatFeatureFile` function**: The new formatter is available for programmatic use.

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
