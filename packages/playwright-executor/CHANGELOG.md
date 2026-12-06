# @autometa/playwright-executor

## 1.0.0-rc.6

### Major Changes

- 606deadc: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.

### Patch Changes

- 8c26bb0f: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/core` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- 9cecf3a6: Report a feature where every scenario is skipped from the Playwright runner process only. Playwright loads spec files in the runner process and again in every worker, so the feature's events would otherwise be emitted once per process.
- Updated dependencies [8c26bb0f]
- Updated dependencies [35770547]
- Updated dependencies [7fbd4188]
- Updated dependencies [72786509]
- Updated dependencies [af891810]
- Updated dependencies [f89d6e70]
- Updated dependencies [6c0c368a]
- Updated dependencies [92575f13]
- Updated dependencies [53fa9cae]
- Updated dependencies [5b1e84a0]
- Updated dependencies [db39610b]
- Updated dependencies [98d48189]
- Updated dependencies [018f686e]
- Updated dependencies [0e8b4e84]
- Updated dependencies [b21db10d]
- Updated dependencies [9cecf3a6]
- Updated dependencies [18421bca]
- Updated dependencies [b745c6a6]
- Updated dependencies [3a2d744f]
- Updated dependencies [dfe3519a]
- Updated dependencies [606deadc]
- Updated dependencies [4402c7a3]
- Updated dependencies [4c2efd59]
- Updated dependencies [0d23fe30]
- Updated dependencies [465813ec]
- Updated dependencies [da5065e5]
- Updated dependencies [7b7a1986]
- Updated dependencies [7b7a1986]
- Updated dependencies [ae247cbe]
- Updated dependencies [ac376fad]
- Updated dependencies [1a59ea2e]
- Updated dependencies [f545199e]
- Updated dependencies [0066796c]
  - @autometa/config@1.0.0-rc.5
  - @autometa/executor@1.0.0-rc.6
  - @autometa/scopes@1.0.0-rc.3
  - @autometa/test-builder@1.0.0-rc.5

## 1.0.0-rc.5

### Patch Changes

- 9a603f77: Emit only declarations from the types build so the published ESM entry (`dist/index.js`) is always the tsup bundle that matches its source map and the CJS entry, instead of whichever of tsup or tsc happened to write it last.
- Updated dependencies [c49c8c8c]
- Updated dependencies [3e86a3ca]
- Updated dependencies [3e86a3ca]
- Updated dependencies [2b75f8c5]
- Updated dependencies [602da8b4]
- Updated dependencies [f46b07b9]
- Updated dependencies [9bdf2b6b]
- Updated dependencies [9bdf2b6b]
  - @autometa/executor@1.0.0-rc.5
  - @autometa/test-builder@1.0.0-rc.4
  - @autometa/config@1.0.0-rc.4
  - @autometa/scopes@1.0.0-rc.2

## 1.0.0-rc.4

### Patch Changes

- Updated dependencies [e5c286b0]
- Updated dependencies [7358725f]
  - @autometa/config@1.0.0-rc.3
  - @autometa/test-builder@1.0.0-rc.3
  - @autometa/executor@1.0.0-rc.4

## 1.0.0-rc.3

### Patch Changes

- @autometa/executor@1.0.0-rc.3

## 1.0.0-rc.2

### Patch Changes

- Updated dependencies [194871e0]
- Updated dependencies [1bd3dbe5]
  - @autometa/executor@1.0.0-rc.2
  - @autometa/config@1.0.0-rc.2
  - @autometa/test-builder@1.0.0-rc.2

## 1.0.0-rc.1

### Patch Changes

- Roll prerelease tag to rc.1+ for the v1 rewrite packages (rc2 drop).
- Updated dependencies
  - @autometa/config@1.0.0-rc.1
  - @autometa/executor@1.0.0-rc.1
  - @autometa/scopes@1.0.0-rc.1
  - @autometa/test-builder@1.0.0-rc.1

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
  - @autometa/config@1.0.0-rc.0
  - @autometa/executor@1.0.0-rc.0
  - @autometa/scopes@1.0.0-rc.0
  - @autometa/test-builder@1.0.0-rc.0

> Changelog initialized during the Autometa v1 rewrite. This executor did not exist in Autometa v0 and begins its history at the upcoming release candidate.
