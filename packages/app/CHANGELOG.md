# @autometa/app

## 1.0.0-rc.3

### Major Changes

- 606deadc7: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.

### Patch Changes

- 8c26bb0f5: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/core` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- Updated dependencies [8c26bb0f5]
- Updated dependencies [606deadc7]
- Updated dependencies [09aae0fa0]
  - @autometa/errors@1.0.0-rc.3
  - @autometa/injection@1.0.0-rc.3

## 1.0.0-rc.2

### Patch Changes

- Updated dependencies [194871e0]
  - @autometa/errors@1.0.0-rc.2
  - @autometa/injection@1.0.0-rc.2

## 1.0.0-rc.1

### Patch Changes

- Roll prerelease tag to rc.1+ for the v1 rewrite packages (rc2 drop).
- Updated dependencies
  - @autometa/errors@1.0.0-rc.1
  - @autometa/injection@1.0.0-rc.1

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
  - @autometa/injection@1.0.0-rc.0

## 0.4.2

### Patch Changes

- Updated dependencies [8df323c]
  - @autometa/injection@0.1.5

## 0.4.1

### Patch Changes

- da669a3: feat: disposable injectables
- Updated dependencies [da669a3]
  - @autometa/injection@0.1.4

## 0.4.0

### Minor Changes

- 7440e9f: feat: new group based hooks for feature, rule, outline and examples

## 0.3.5

### Patch Changes

- 1d3f84e: fix: getApp returned app without di container reference

## 0.3.4

### Patch Changes

- Updated dependencies [2aee2a4]
  - @autometa/injection@0.1.3

## 0.3.3

### Patch Changes

- 536004e: fix: injection errors and http client hooks

  - The new dependency injection library sometimes returned class prototypes instead of class instances due to inconsistent caching of decorated types.
  - HTTP client hooks were not executing when certain builder methods were called.

- bac2661: fix: world not defined on app
- Updated dependencies [536004e]
  - @autometa/injection@0.1.2

## 0.3.2

### Patch Changes

- Updated dependencies [d563916]
  - @autometa/injection@0.1.1

## 0.3.1

### Patch Changes

- 6c4bb8d: fix: getApp function not defined

## 0.3.0

### Minor Changes

- 98d911f: feat: replace tsyringe with custom DI solution

### Patch Changes

- Updated dependencies [98d911f]
  - @autometa/injection@0.1.0

## 0.2.4

### Patch Changes

- Updated dependencies [3fe2ad4]
  - @autometa/errors@0.2.2
  - @autometa/asserters@0.1.8
  - @autometa/fixture-proxies@0.1.3
  - @autometa/phrases@0.1.12

## 0.2.3

### Patch Changes

- Updated dependencies [3493bb6]
  - @autometa/errors@0.2.1
  - @autometa/asserters@0.1.7
  - @autometa/fixture-proxies@0.1.2
  - @autometa/phrases@0.1.11

## 0.2.2

### Patch Changes

- 8ec0cdc: fix: allow whitelist for tracked types, don't auto-track World
- Updated dependencies [8ec0cdc]
  - @autometa/fixture-proxies@0.1.1

## 0.2.1

### Patch Changes

- Updated dependencies [0c070cb]
  - @autometa/asserters@0.1.6
  - @autometa/phrases@0.1.10

## 0.2.0

### Minor Changes

- 8f116d9: feat: access tracker and error catching proxies on fixtures

### Patch Changes

- Updated dependencies [b5ce008]
- Updated dependencies [8f116d9]
  - @autometa/errors@0.2.0
  - @autometa/fixture-proxies@0.1.0
  - @autometa/asserters@0.1.5
  - @autometa/phrases@0.1.9

## 0.1.13

### Patch Changes

- 04ed85d: feat: added HTP client based on axios
- Updated dependencies [04ed85d]
  - @autometa/asserters@0.1.4
  - @autometa/phrases@0.1.8
  - @autometa/errors@0.1.4

## 0.1.12

### Patch Changes

- 4ee4e99: Fixes strings like 'abc2bd' being parsed as NaN in `primitive` expression type. Not supports comma and decimal delimters (EU, US respectively

## 0.1.11

### Patch Changes

- Release Bump
- Updated dependencies
  - @autometa/phrases@0.1.7

## 0.1.10

### Patch Changes

- Updated dependencies [85050386]
  - @autometa/phrases@0.1.6

## 0.1.9

### Patch Changes

- ddbdb401: Fix: World object not resolving correctly with DI

## 0.1.8

### Patch Changes

- 53f958e1: Fix: steps not executing onStepEnded event when an error was thrown
- Updated dependencies [53f958e1]
  - @autometa/asserters@0.1.3
  - @autometa/errors@0.1.3
  - @autometa/phrases@0.1.5

## 0.1.7

### Patch Changes

- Fix: bad dist published

## 0.1.6

### Patch Changes

- f167963f: Fix: typo in AutometaWorld 'dfromPhrase' -> 'fromPhrase'

## 0.1.5

### Patch Changes

- Updated dependencies [12bd4b1e]
  - @autometa/errors@0.1.2
  - @autometa/asserters@0.1.2
  - @autometa/phrases@0.1.4

## 0.1.4

### Patch Changes

- 4a16497d: fix(scopes): hooks not executing without tag expressions

## 0.1.3

### Patch Changes

- Updated dependencies [0cc7f6aa]
  - @autometa/phrases@0.1.3

## 0.1.2

### Patch Changes

- e8f02f3a: Small bug fixes, unit test coverage, tag expressions
- Updated dependencies [e8f02f3a]
  - @autometa/phrases@0.1.2
  - @autometa/errors@0.1.1
  - @autometa/asserters@0.1.1

## 0.1.1

### Patch Changes

- Updated dependencies [bf23fc4]
  - @autometa/phrases@0.1.1

## 0.1.0

### Minor Changes

- 554b77e: Releasing packages

### Patch Changes

- Updated dependencies [554b77e]
  - @autometa/asserters@0.1.0
  - @autometa/errors@0.1.0
  - @autometa/phrases@0.1.0
