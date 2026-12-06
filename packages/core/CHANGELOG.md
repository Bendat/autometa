# @autometa/core

## 1.0.0-rc.7

### Major Changes

- 606deadc: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.

### Minor Changes

- 18421bca: Re-export `is`, `EnsureAggregateError`, `SoftFailure`, `SoftChain`, `EnsureStatics`, `Matcher`, `DeepExpected` and `DeepPartialExpected` from `@autometa/core` (the whole assertions package is also available from `@autometa/core/assert`).
- d30c3f7f: Re-export the argument types of the new `ensure` collection, string and date matchers from `@autometa/core`: `ContainOptions`, `DateLike`, `DateTolerance`, `LengthRange`, `LineExpectation`, `SatisfyAnyCheck` and `SatisfyCheck`.
- 98dde261: Re-export `EventuallyError`, `UnawaitedAssertionError`, `EventuallyChain`, `EventuallyOptions` and `ResolvesChain` from `@autometa/core`.
- b2c6c082: A step can declare its table and doc string in its options, and `world.table` and `world.docString` are then typed. The steps environment gains `tableOf` (column types name the runner's own parameter types, so a misspelt name does not compile) and `docStringOf`; `defineTableType`, `defineDocStringType` and the Standard Schema types come from `@autometa/gherkin`, which `@autometa/core` re-exports.

  ```ts
  const { When, tableOf, docStringOf } = runner.steps();

  When(
    "I place these orders",
    async (world) => {
      for (const order of world.table.hashes()) {
        order; // { drink: string; shots: number }
      }
    },
    { table: tableOf({ drink: "string", shots: "int" }) }
  );

  When(
    "I submit this order",
    (world) => world.docString.value, // typed by the schema
    { docString: docStringOf.json(OrderSchema) }
  );
  ```

  `transpose: true` reads a vertical (key/value) table through the same declaration and needs a `table`. `tableOf(...).optional()` and `docStringOf(...).optional()` make `table` / `docString` possibly `undefined`. A step that declares nothing is unchanged, and `world.runtime.requireDataTable()`, `requireTable` and the doc-string helpers keep working. The runner now depends on `@autometa/gherkin`.

### Patch Changes

- 8c26bb0f: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/core` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- Updated dependencies [98dde261]
- Updated dependencies [d30c3f7f]
- Updated dependencies [6a931e73]
- Updated dependencies [18421bca]
- Updated dependencies [5b1e84a0]
- Updated dependencies [8c26bb0f]
- Updated dependencies [4bfdbb6b]
- Updated dependencies [ba4f51f1]
- Updated dependencies [35770547]
- Updated dependencies [6a86815e]
- Updated dependencies [02eb3598]
- Updated dependencies [3a2d744f]
- Updated dependencies [3327f48d]
- Updated dependencies [bfcb86e7]
- Updated dependencies [e27c175c]
- Updated dependencies [da9e1d4d]
- Updated dependencies [0df4fa86]
- Updated dependencies [01885b12]
- Updated dependencies [35658de9]
- Updated dependencies [ea5256e1]
- Updated dependencies [5e7df2e2]
- Updated dependencies [90da97df]
- Updated dependencies [3efe7ec2]
- Updated dependencies [9cecf3a6]
- Updated dependencies [87415d52]
- Updated dependencies [7fbd4188]
- Updated dependencies [72786509]
- Updated dependencies [d91497ee]
- Updated dependencies [af891810]
- Updated dependencies [f9722726]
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
- Updated dependencies [4fe044d3]
- Updated dependencies [d56664af]
- Updated dependencies [5b1e84a0]
- Updated dependencies [018f686e]
- Updated dependencies [2c356adf]
- Updated dependencies [5462ca51]
- Updated dependencies [39a36a48]
- Updated dependencies [88baf72c]
- Updated dependencies [1f406f78]
- Updated dependencies [5b804345]
- Updated dependencies [98dde261]
- Updated dependencies [1b816978]
- Updated dependencies [606deadc]
- Updated dependencies [f20e3506]
- Updated dependencies [4402c7a3]
- Updated dependencies [31f8873a]
- Updated dependencies [4c2efd59]
- Updated dependencies [0c7157b4]
- Updated dependencies [7b91bf02]
- Updated dependencies [0d23fe30]
- Updated dependencies [da5065e5]
- Updated dependencies [5fac7685]
- Updated dependencies [7b7a1986]
- Updated dependencies [7b7a1986]
- Updated dependencies [98dde261]
- Updated dependencies [18421bca]
- Updated dependencies [b2c6c082]
- Updated dependencies [ae247cbe]
- Updated dependencies [ac376fad]
- Updated dependencies [1a59ea2e]
- Updated dependencies [f545199e]
- Updated dependencies [0066796c]
- Updated dependencies [7a3849cc]
- Updated dependencies [09aae0fa]
  - @autometa/assertions@1.0.0-rc.7
  - @autometa/bind-decorator@1.0.0-rc.2
  - @autometa/cli@1.0.0-rc.9
  - @autometa/config@1.0.0-rc.5
  - @autometa/cucumber-expressions@1.0.0-rc.4
  - @autometa/datetime@1.0.0-rc.4
  - @autometa/dto-builder@1.0.0-rc.4
  - @autometa/errors@1.0.0-rc.3
  - @autometa/executor@1.0.0-rc.6
  - @autometa/gherkin@1.0.0-rc.3
  - @autometa/http@2.0.0-rc.7
  - @autometa/injection@1.0.0-rc.3
  - @autometa/phrases@1.0.0-rc.4
  - @autometa/runner@1.0.0-rc.7
  - @autometa/scopes@1.0.0-rc.3
  - @autometa/status-codes@1.0.0-rc.2
  - @autometa/types@1.0.0-rc.3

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
