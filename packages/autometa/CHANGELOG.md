# @autometa/core

## 1.0.0-rc.6

### Patch Changes

- e1eadf54: Fix ESM entry points that failed to load in plain Node: `@autometa/core` re-exported executor types as runtime values, and `@autometa/cli` imported `source-map-support/register` without the `.js` extension.
- Updated dependencies [c49c8c8c]
- Updated dependencies [e1eadf54]
- Updated dependencies [3e86a3ca]
- Updated dependencies [3e86a3ca]
- Updated dependencies [e1eadf54]
- Updated dependencies [88030102]
- Updated dependencies [c76f2fca]
- Updated dependencies [34bca15d]
- Updated dependencies [2b75f8c5]
- Updated dependencies [602da8b4]
- Updated dependencies [f46b07b9]
- Updated dependencies [915b66fb]
- Updated dependencies [2c80e858]
- Updated dependencies [9bdf2b6b]
- Updated dependencies [1548c0c6]
- Updated dependencies [1548c0c6]
- Updated dependencies [9bdf2b6b]
  - @autometa/executor@1.0.0-rc.5
  - @autometa/types@1.0.0-rc.2
  - @autometa/cli@1.0.0-rc.8
  - @autometa/config@1.0.0-rc.4
  - @autometa/datetime@1.0.0-rc.3
  - @autometa/dto-builder@1.0.0-rc.3
  - @autometa/assertions@1.0.0-rc.6
  - @autometa/scopes@1.0.0-rc.2
  - @autometa/http@2.0.0-rc.6
  - @autometa/cucumber-expressions@1.0.0-rc.3
  - @autometa/runner@1.0.0-rc.6
  - @autometa/phrases@1.0.0-rc.3

## 1.0.0-rc.5

### Patch Changes

- Updated dependencies [a96d0fa7]
- Updated dependencies [fa33083c]
  - @autometa/assertions@1.0.0-rc.5
  - @autometa/cli@1.0.0-rc.7
  - @autometa/http@2.0.0-rc.5
  - @autometa/runner@1.0.0-rc.5

## 1.0.0-rc.4

### Patch Changes

- e5c286b0: Add configurable directory-based scoping for hoisted feature files (while keeping `@scope(...)` as an override), and improve runner filtering behaviour when using native Vitest.
- Updated dependencies [e5c286b0]
  - @autometa/cli@1.0.0-rc.6
  - @autometa/config@1.0.0-rc.3
  - @autometa/executor@1.0.0-rc.4
  - @autometa/runner@1.0.0-rc.4
  - @autometa/assertions@1.0.0-rc.4
  - @autometa/http@2.0.0-rc.4

## 1.0.0-rc.3

### Patch Changes

- @autometa/executor@1.0.0-rc.3
- @autometa/assertions@1.0.0-rc.3
- @autometa/cli@1.0.0-rc.5
- @autometa/runner@1.0.0-rc.3
- @autometa/http@2.0.0-rc.3

## 1.0.0-rc.2

### Minor Changes

- 194871e0: Introduce the unified umbrella package `@autometa/core` that re-exports user-facing APIs and exposes the `autometa` CLI. Migrate example projects to use `@autometa/core` subpaths to simplify installation and imports.

  Internal fixes:

  - Remove TypeScript `declare` fields in `@autometa/injection` and `@autometa/errors` to improve compatibility with certain transpilers.
  - Convert several `@autometa/executor` re-exports to type-only to avoid runtime export issues under various transforms.

  Example improvements:

  - Playwright example now uses ESNext/Bundler module resolution and exports a fully-typed `ensure` facade with domain plugins (response/json/recipes/order/runtime) to fix `ensure.response` typing.
  - Parameter types updated to avoid `unknown` on region expectations.

  No breaking API changes to existing packages, but consumers are encouraged to adopt `@autometa/core` for a simpler DX.

### Patch Changes

- Updated dependencies [680641ec]
- Updated dependencies [1a0eebfa]
- Updated dependencies [1bd3dbe5]
- Updated dependencies [194871e0]
- Updated dependencies [14eebacf]
- Updated dependencies [1bd3dbe5]
  - @autometa/runner@1.0.0-rc.2
  - @autometa/cli@1.0.0-rc.4
  - @autometa/http@2.0.0-rc.2
  - @autometa/errors@1.0.0-rc.2
  - @autometa/injection@1.0.0-rc.2
  - @autometa/executor@1.0.0-rc.2
  - @autometa/gherkin@1.0.0-rc.2
  - @autometa/config@1.0.0-rc.2
  - @autometa/cucumber-expressions@1.0.0-rc.2
  - @autometa/datetime@1.0.0-rc.2
  - @autometa/assertions@1.0.0-rc.2
  - @autometa/dto-builder@1.0.0-rc.2
  - @autometa/phrases@1.0.0-rc.2
