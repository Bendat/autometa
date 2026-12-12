# Gherkin

## 1.0.0-rc.3

### Major Changes

- 606deadc7: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.

### Patch Changes

- 8c26bb0f5: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/core` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- 7b863ac9b: Fixes the ES module build of `@autometa/core` failing to load under Playwright's loader with "Named export 'getPath' not found. The requested module '@jest/expect-utils' is a CommonJS module". These packages imported names from CommonJS dependencies (`@jest/expect-utils`, `jest-diff`, `jest-matcher-utils`, `closest-match`, `@babel/code-frame`, `esbuild`, `cli-highlight`, `yaml`), which Node resolves only for the names it can detect statically. They now read the names off the module namespace, which works under every loader and in the CommonJS build. `import { defineSuite } from "@autometa/core"` now works on every runner, Playwright included. `pnpm run verify:entrypoints` fails when a built ES module file imports a named export from a CommonJS-only dependency.
- Updated dependencies [8c26bb0f5]
- Updated dependencies [606deadc7]
- Updated dependencies [09aae0fa0]
  - @autometa/errors@1.0.0-rc.3

## 1.0.0-rc.2

### Patch Changes

- Updated dependencies [194871e0]
  - @autometa/errors@1.0.0-rc.2

## 1.0.0-rc.1

### Patch Changes

- Roll prerelease tag to rc.1+ for the v1 rewrite packages (rc2 drop).
- Updated dependencies
  - @autometa/errors@1.0.0-rc.1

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
  - @autometa/errors@1.0.0-rc.0

## 0.1.8

### Patch Changes

- Updated dependencies [3fe2ad4]
  - @autometa/errors@0.2.2

## 0.1.7

### Patch Changes

- Updated dependencies [3493bb6]
  - @autometa/errors@0.2.1

## 0.1.6

### Patch Changes

- 0c070cb: fix: export 'lie'

## 0.1.5

### Patch Changes

- Updated dependencies [b5ce008]
  - @autometa/errors@0.2.0

## 0.1.4

### Patch Changes

- 04ed85d: feat: added HTP client based on axios
- Updated dependencies [04ed85d]
  - @autometa/errors@0.1.4

## 0.1.3

### Patch Changes

- 53f958e1: Fix: steps not executing onStepEnded event when an error was thrown
- Updated dependencies [53f958e1]
  - @autometa/errors@0.1.3

## 0.1.2

### Patch Changes

- Updated dependencies [12bd4b1e]
  - @autometa/errors@0.1.2

## 0.1.1

### Patch Changes

- Updated dependencies [e8f02f3a]
  - @autometa/errors@0.1.1

## 0.1.0

### Minor Changes

- 554b77e: Releasing packages

### Patch Changes

- Updated dependencies [554b77e]
  - @autometa/errors@0.1.0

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
