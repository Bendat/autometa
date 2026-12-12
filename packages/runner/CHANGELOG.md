# @autometa/runner

## 1.0.0-rc.7

### Major Changes

- 606deadc7: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.
- 0454d5ee0: Remove the RC builder (D-67). `CucumberRunner` and its static steps global, `createRunnerBuilder` and the builder's types (`RunnerBuilder`, `DerivableRunnerBuilder`, `RunnerStepsSurface`, `RunnerDecoratorsSurface`, `RunnerBindingsSurface`, the `App` composition helpers, `WORLD_TOKEN`), the decorator runner (`createDecoratorRunner`), the global runner (`createGlobalRunner`, `getGlobalRunner`, `configureGlobalRunner` and the other global-runner helpers), `getCurrentRunnerSteps` and its setters, and `bindingsTS()` are gone, with no shim and no deprecation period. The package keeps `createRunner`, `RunnerContext`, the parameter registry adapter, `coordinateRunnerFeature` and the step-data and pending helpers re-exported from `@autometa/executor`: the suite tree's executor and the runner adapters use them. The package no longer depends on `@autometa/assertions` or `@autometa/injection`. Write the project as a suite tree. See the migration guide (`getting-started/migration-v1`, "If you wrote rc builder code").

### Minor Changes

- 98dde2613: Expose `ensure.eventually` and `ensure.soft.eventually` on the steps surface, next to `ensure.soft` and `ensure.all`. They do not depend on the world, so they also work on the world-bound facade and outside a step.
- 18421bcad: The `ensure` exposed to step definitions now includes `ensure.soft(subject)` and `ensure.all(callback)`, both in the world-bound facade and in the implicit `ensure` available before a world exists.
- b2c6c0824: A step can declare its table and doc string in its options, and `world.table` and `world.docString` are then typed. The steps environment gains `tableOf` (column types name the runner's own parameter types, so a misspelt name does not compile) and `docStringOf`; `defineTableType`, `defineDocStringType` and the Standard Schema types come from `@autometa/gherkin`, which `@autometa/core` re-exports.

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

- 8c26bb0f5: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/core` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- dfe3519a1: Timeouts accept duration strings such as `'500ms'`, `'30s'`, `'2m'` and `'1.5h'`, the same forms `@autometa/assertions` takes for `ensure.eventually`. This works for the config `test.timeout`, and for feature, rule, scenario, step and hook timeouts. Numbers (milliseconds), `[value, unit]` tuples and `{ duration, unit }` objects keep working. A malformed string such as `'30sec'` fails with an error that lists the accepted forms (config validation rejects it at load time).
- ac376fade: A step or hook definition's recorded `source` now points at the user's step file and line instead of the registering library. Autometa's own packages are skipped by package name as well as by path, and a step file the CLI compiled into its cache is mapped back through the bundle's inline source map to the original `.ts` file. The Cucumber Messages `stepDefinition.sourceReference` therefore appears for step files inside the project.
- Updated dependencies [9cc83f46c]
- Updated dependencies [8c26bb0f5]
- Updated dependencies [357705477]
- Updated dependencies [7fbd41886]
- Updated dependencies [af8918108]
- Updated dependencies [6c0c368a1]
- Updated dependencies [92575f131]
- Updated dependencies [53fa9cae8]
- Updated dependencies [5b1e84a01]
- Updated dependencies [db39610bf]
- Updated dependencies [98d48189e]
- Updated dependencies [018f686e4]
- Updated dependencies [0ec77ab44]
- Updated dependencies [0e8b4e84f]
- Updated dependencies [b21db10d2]
- Updated dependencies [8b7d92250]
- Updated dependencies [65d17ec4a]
- Updated dependencies [9cecf3a62]
- Updated dependencies [18421bcad]
- Updated dependencies [b745c6a63]
- Updated dependencies [3a2d744f7]
- Updated dependencies [dfe3519a1]
- Updated dependencies [936a7b32b]
- Updated dependencies [5b1e84a01]
- Updated dependencies [3bcffc028]
- Updated dependencies [018f686e4]
- Updated dependencies [4705c95d1]
- Updated dependencies [2c356adfd]
- Updated dependencies [5462ca51f]
- Updated dependencies [39a36a488]
- Updated dependencies [b124a885e]
- Updated dependencies [88baf72cf]
- Updated dependencies [51411ed5f]
- Updated dependencies [606deadc7]
- Updated dependencies [0d23fe30e]
- Updated dependencies [7b7a19866]
- Updated dependencies [e6b5f88c7]
- Updated dependencies [9b341eb21]
- Updated dependencies [7c36d9be7]
- Updated dependencies [0454d5ee0]
- Updated dependencies [ae247cbec]
- Updated dependencies [ac376fade]
- Updated dependencies [1a59ea2ee]
- Updated dependencies [c5b0b06fe]
- Updated dependencies [f545199e5]
- Updated dependencies [444d3d531]
- Updated dependencies [0066796c6]
- Updated dependencies [3e5950326]
- Updated dependencies [6dab5d9ba]
- Updated dependencies [7fbf2772e]
- Updated dependencies [e7ac67526]
  - @autometa/scopes@1.0.0-rc.3
  - @autometa/coordinator@1.0.0-rc.6
  - @autometa/cucumber-expressions@1.0.0-rc.4
  - @autometa/executor@1.0.0-rc.6
  - @autometa/gherkin@1.0.0-rc.3

## 1.0.0-rc.6

### Minor Changes

- 1548c0c6: Group environments created with `builder.group("name")` now inherit the root-level steps and hooks registered on the environment they were derived from, so shared steps no longer need an `installCommonSteps(env)` style installer. The merge happens when the plan is read, so definitions registered before or after the group was created are included, each definition keeps its source file (module step scoping is unaffected), definitions installed on both environments from the same call site are de-duplicated, and hooks run once. A group's own steps take precedence over inherited ones with the same text. `fork()` stays an isolated copy.

### Patch Changes

- 1548c0c6: Fix `App.compositionRoot(...)` returning an app registered earlier in an `extendApp` chain (for example by a base `.app(...)`) instead of its own app. `extendWorld(...)` and `extendApp(...)` now preserve the ensure facets configured through `assertionPlugins(...)` / `assertions(...)`, both in types and at runtime, so `.assertionPlugins()` no longer has to be re-applied last.
- Updated dependencies [c49c8c8c]
- Updated dependencies [3e86a3ca]
- Updated dependencies [34bca15d]
- Updated dependencies [2b75f8c5]
- Updated dependencies [602da8b4]
- Updated dependencies [f46b07b9]
- Updated dependencies [2c80e858]
- Updated dependencies [9bdf2b6b]
  - @autometa/executor@1.0.0-rc.5
  - @autometa/assertions@1.0.0-rc.6
  - @autometa/scopes@1.0.0-rc.2
  - @autometa/cucumber-expressions@1.0.0-rc.3
  - @autometa/coordinator@1.0.0-rc.5

## 1.0.0-rc.5

### Patch Changes

- Updated dependencies [a96d0fa7]
  - @autometa/assertions@1.0.0-rc.5

## 1.0.0-rc.4

### Patch Changes

- @autometa/coordinator@1.0.0-rc.4
- @autometa/executor@1.0.0-rc.4
- @autometa/assertions@1.0.0-rc.4

## 1.0.0-rc.3

### Patch Changes

- @autometa/executor@1.0.0-rc.3
- @autometa/assertions@1.0.0-rc.3
- @autometa/coordinator@1.0.0-rc.3

## 1.0.0-rc.2

### Minor Changes

- 680641ec: feat(runner): expose `ensure` on `runner.bindingsTS()` surface

  - Add `ensure` to the bindings TS surface, delegating to `steps().ensure`.
  - Enables convenient `const { Binding, Given, ensure } = runner.bindingsTS();` usage.
  - Typed as `any` to avoid leaking builder facet generics through the bindings API while preserving runtime behavior.

### Patch Changes

- 14eebacf: fix: preserve assertion plugins after world/app changes
- Updated dependencies [194871e0]
- Updated dependencies [1bd3dbe5]
  - @autometa/injection@1.0.0-rc.2
  - @autometa/executor@1.0.0-rc.2
  - @autometa/coordinator@1.0.0-rc.2
  - @autometa/cucumber-expressions@1.0.0-rc.2
  - @autometa/assertions@1.0.0-rc.2

## 1.0.0-rc.1

### Patch Changes

- Roll prerelease tag to rc.1+ for the v1 rewrite packages (rc2 drop).
- Updated dependencies
  - @autometa/assertions@1.0.0-rc.1
  - @autometa/coordinator@1.0.0-rc.1
  - @autometa/cucumber-expressions@1.0.0-rc.1
  - @autometa/executor@1.0.0-rc.1
  - @autometa/injection@1.0.0-rc.1
  - @autometa/scopes@1.0.0-rc.1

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
  - @autometa/assertions@1.0.0-rc.0
  - @autometa/coordinator@1.0.0-rc.0
  - @autometa/cucumber-expressions@1.0.0-rc.0
  - @autometa/executor@1.0.0-rc.0
  - @autometa/injection@1.0.0-rc.0
  - @autometa/scopes@1.0.0-rc.0

## 0.6.4

### Patch Changes

- Updated dependencies [11859b0]
  - @autometa/jest-executor@0.6.4
  - @autometa/coordinator@0.3.33

## 0.6.3

### Patch Changes

- Updated dependencies [57e6e0e]
  - @autometa/jest-executor@0.6.3
  - @autometa/coordinator@0.3.32

## 0.6.2

### Patch Changes

- 8df323c: feat: tag filters for disposer methods
- Updated dependencies [8df323c]
  - @autometa/jest-executor@0.6.2
  - @autometa/injection@0.1.5
  - @autometa/coordinator@0.3.31
  - @autometa/app@0.4.2
  - @autometa/http@1.4.20
  - @autometa/gherkin@0.7.2
  - @autometa/scopes@0.7.2
  - @autometa/test-builder@0.4.2
  - @autometa/config@0.1.27
  - @autometa/cucumber-expressions@0.4.4
  - @autometa/events@0.3.2

## 0.6.1

### Patch Changes

- da669a3: feat: disposable injectables
- Updated dependencies [da669a3]
  - @autometa/jest-executor@0.6.1
  - @autometa/injection@0.1.4
  - @autometa/app@0.4.1
  - @autometa/coordinator@0.3.30
  - @autometa/http@1.4.19
  - @autometa/config@0.1.26
  - @autometa/cucumber-expressions@0.4.3
  - @autometa/scopes@0.7.1
  - @autometa/test-builder@0.4.1
  - @autometa/gherkin@0.7.1
  - @autometa/events@0.3.1

## 0.6.0

### Minor Changes

- 7440e9f: feat: new group based hooks for feature, rule, outline and examples

### Patch Changes

- Updated dependencies [7440e9f]
  - @autometa/jest-executor@0.6.0
  - @autometa/test-builder@0.4.0
  - @autometa/gherkin@0.7.0
  - @autometa/events@0.3.0
  - @autometa/scopes@0.7.0
  - @autometa/app@0.4.0
  - @autometa/coordinator@0.3.29
  - @autometa/config@0.1.25
  - @autometa/cucumber-expressions@0.4.2
  - @autometa/http@1.4.18

## 0.5.11

### Patch Changes

- Updated dependencies [205ee3b]
  - @autometa/gherkin@0.6.15
  - @autometa/coordinator@0.3.28
  - @autometa/events@0.2.27
  - @autometa/jest-executor@0.5.10
  - @autometa/scopes@0.6.6
  - @autometa/test-builder@0.3.8

## 0.5.10

### Patch Changes

- Updated dependencies [bc46a37]
  - @autometa/test-builder@0.3.7
  - @autometa/coordinator@0.3.27
  - @autometa/jest-executor@0.5.9

## 0.5.9

### Patch Changes

- Updated dependencies [23dacf2]
  - @autometa/jest-executor@0.5.8
  - @autometa/test-builder@0.3.6
  - @autometa/coordinator@0.3.26

## 0.5.8

### Patch Changes

- Updated dependencies [1d3f84e]
  - @autometa/app@0.3.5
  - @autometa/config@0.1.24
  - @autometa/coordinator@0.3.25
  - @autometa/cucumber-expressions@0.4.1
  - @autometa/http@1.4.17
  - @autometa/jest-executor@0.5.7
  - @autometa/scopes@0.6.5
  - @autometa/test-builder@0.3.5

## 0.5.7

### Patch Changes

- Updated dependencies [6e2203c]
  - @autometa/jest-executor@0.5.6
  - @autometa/gherkin@0.6.14
  - @autometa/coordinator@0.3.24
  - @autometa/events@0.2.26
  - @autometa/scopes@0.6.4
  - @autometa/test-builder@0.3.4

## 0.5.6

### Patch Changes

- Updated dependencies [f7fb5ae]
  - @autometa/jest-executor@0.5.5
  - @autometa/coordinator@0.3.23

## 0.5.5

### Patch Changes

- Updated dependencies [ba8c1f7]
  - @autometa/jest-executor@0.5.4
  - @autometa/coordinator@0.3.22

## 0.5.4

### Patch Changes

- Updated dependencies [bf6e5dd]
  - @autometa/gherkin@0.6.13
  - @autometa/coordinator@0.3.21
  - @autometa/events@0.2.25
  - @autometa/jest-executor@0.5.3
  - @autometa/scopes@0.6.3
  - @autometa/test-builder@0.3.3

## 0.5.3

### Patch Changes

- Updated dependencies [c9cc41c]
  - @autometa/test-builder@0.3.2
  - @autometa/gherkin@0.6.12
  - @autometa/coordinator@0.3.20
  - @autometa/jest-executor@0.5.2
  - @autometa/events@0.2.24
  - @autometa/scopes@0.6.2

## 0.5.2

### Patch Changes

- Updated dependencies [be770fc]
  - @autometa/jest-executor@0.5.1
  - @autometa/gherkin@0.6.11
  - @autometa/coordinator@0.3.19
  - @autometa/events@0.2.23
  - @autometa/scopes@0.6.1
  - @autometa/test-builder@0.3.1

## 0.5.1

### Patch Changes

- Updated dependencies [f60af5c]
  - @autometa/http@1.4.16

## 0.5.0

### Minor Changes

- 884c9dd: Add support to access App instance from cucumber expression transformer

### Patch Changes

- Updated dependencies [884c9dd]
  - @autometa/cucumber-expressions@0.4.0
  - @autometa/jest-executor@0.5.0
  - @autometa/test-builder@0.3.0
  - @autometa/scopes@0.6.0
  - @autometa/coordinator@0.3.18

## 0.4.22

### Patch Changes

- Updated dependencies [7a2a8ba]
  - @autometa/jest-executor@0.4.17
  - @autometa/coordinator@0.3.17

## 0.4.21

### Patch Changes

- Updated dependencies [74f7d30]
  - @autometa/jest-executor@0.4.16
  - @autometa/coordinator@0.3.16

## 0.4.20

### Patch Changes

- Updated dependencies [dfd1f81]
  - @autometa/file-proxies@0.2.0

## 0.4.19

### Patch Changes

- Updated dependencies [fdc17af]
  - @autometa/http@1.4.15

## 0.4.18

### Patch Changes

- Updated dependencies [d759d5c]
  - @autometa/http@1.4.14

## 0.4.17

### Patch Changes

- Updated dependencies [51ad241]
  - @autometa/gherkin@0.6.10
  - @autometa/coordinator@0.3.15
  - @autometa/events@0.2.22
  - @autometa/jest-executor@0.4.15
  - @autometa/scopes@0.5.12
  - @autometa/test-builder@0.2.13

## 0.4.16

### Patch Changes

- @autometa/gherkin@0.6.9
- @autometa/http@1.4.13
- @autometa/scopes@0.5.11
- @autometa/test-builder@0.2.12
- @autometa/coordinator@0.3.14
- @autometa/events@0.2.21
- @autometa/jest-executor@0.4.14

## 0.4.15

### Patch Changes

- Updated dependencies [4e78dc4]
  - @autometa/scopes@0.5.10
  - @autometa/coordinator@0.3.13
  - @autometa/jest-executor@0.4.13
  - @autometa/test-builder@0.2.11

## 0.4.14

### Patch Changes

- Updated dependencies [7a10612]
  - @autometa/scopes@0.5.9
  - @autometa/coordinator@0.3.12
  - @autometa/jest-executor@0.4.12
  - @autometa/test-builder@0.2.10

## 0.4.13

### Patch Changes

- Updated dependencies [0a250f4]
  - @autometa/http@1.4.12

## 0.4.12

### Patch Changes

- Updated dependencies [b579743]
  - @autometa/http@1.4.11

## 0.4.11

### Patch Changes

- Updated dependencies [dbc0eda]
  - @autometa/http@1.4.10

## 0.4.10

### Patch Changes

- Updated dependencies [2aee2a4]
- Updated dependencies [2aee2a4]
  - @autometa/http@1.4.9
  - @autometa/injection@0.1.3
  - @autometa/app@0.3.4
  - @autometa/jest-executor@0.4.11
  - @autometa/gherkin@0.6.8
  - @autometa/scopes@0.5.8
  - @autometa/test-builder@0.2.9
  - @autometa/config@0.1.23
  - @autometa/coordinator@0.3.11
  - @autometa/events@0.2.20

## 0.4.9

### Patch Changes

- Updated dependencies [536004e]
- Updated dependencies [bac2661]
  - @autometa/injection@0.1.2
  - @autometa/http@1.4.8
  - @autometa/app@0.3.3
  - @autometa/jest-executor@0.4.10
  - @autometa/gherkin@0.6.7
  - @autometa/scopes@0.5.7
  - @autometa/test-builder@0.2.8
  - @autometa/config@0.1.22
  - @autometa/coordinator@0.3.10
  - @autometa/events@0.2.19

## 0.4.8

### Patch Changes

- Updated dependencies [cccedea]
  - @autometa/http@1.4.7
  - @autometa/gherkin@0.6.6
  - @autometa/scopes@0.5.6
  - @autometa/test-builder@0.2.7
  - @autometa/coordinator@0.3.9
  - @autometa/events@0.2.18
  - @autometa/jest-executor@0.4.9

## 0.4.7

### Patch Changes

- @autometa/gherkin@0.6.5
- @autometa/http@1.4.6
- @autometa/scopes@0.5.5
- @autometa/test-builder@0.2.6
- @autometa/coordinator@0.3.8
- @autometa/events@0.2.17
- @autometa/jest-executor@0.4.8

## 0.4.6

### Patch Changes

- @autometa/gherkin@0.6.4
- @autometa/http@1.4.5
- @autometa/scopes@0.5.4
- @autometa/test-builder@0.2.5
- @autometa/coordinator@0.3.7
- @autometa/events@0.2.16
- @autometa/jest-executor@0.4.7

## 0.4.5

### Patch Changes

- Updated dependencies
  - @autometa/gherkin@0.6.3
  - @autometa/http@1.4.4
  - @autometa/scopes@0.5.3
  - @autometa/test-builder@0.2.4
  - @autometa/coordinator@0.3.6
  - @autometa/events@0.2.15
  - @autometa/jest-executor@0.4.6

## 0.4.4

### Patch Changes

- @autometa/gherkin@0.6.2
- @autometa/http@1.4.3
- @autometa/scopes@0.5.2
- @autometa/test-builder@0.2.3
- @autometa/coordinator@0.3.5
- @autometa/events@0.2.14
- @autometa/jest-executor@0.4.5

## 0.4.3

### Patch Changes

- @autometa/gherkin@0.6.1
- @autometa/http@1.4.2
- @autometa/scopes@0.5.1
- @autometa/test-builder@0.2.2
- @autometa/coordinator@0.3.4
- @autometa/events@0.2.13
- @autometa/jest-executor@0.4.4

## 0.4.2

### Patch Changes

- Updated dependencies [16634f7]
  - @autometa/http@1.4.1

## 0.4.1

### Patch Changes

- 04c3aaf: fix: exposes `TableDocument` class from `@autometa/runner`

## 0.4.0

### Minor Changes

- 7e9d2bc: feat: Table Documents

  Introduces a new way of handling tables which are horizontal (HTable) or vertical (VTable) which maps
  the headers of a table to an object properties, defined using a class.

  [docs](https://bendat.github.io/autometa/docs/cucumber/test_runner/datatables#table-documents)

### Patch Changes

- Updated dependencies [7e9d2bc]
  - @autometa/gherkin@0.6.0
  - @autometa/scopes@0.5.0
  - @autometa/http@1.4.0
  - @autometa/test-builder@0.2.1
  - @autometa/coordinator@0.3.3
  - @autometa/events@0.2.12
  - @autometa/jest-executor@0.4.3

## 0.3.3

### Patch Changes

- Updated dependencies [d563916]
- Updated dependencies [82168a2]
  - @autometa/test-builder@0.2.0
  - @autometa/injection@0.1.1
  - @autometa/gherkin@0.5.8
  - @autometa/scopes@0.4.14
  - @autometa/file-proxies@0.1.0
  - @autometa/http@1.3.0
  - @autometa/coordinator@0.3.2
  - @autometa/jest-executor@0.4.2
  - @autometa/app@0.3.2
  - @autometa/events@0.2.11
  - @autometa/config@0.1.21

## 0.3.2

### Patch Changes

- a833a27: fix: Inject decorator not being exported

## 0.3.1

### Patch Changes

- 6c4bb8d: fix: getApp function not defined
- Updated dependencies [6c4bb8d]
  - @autometa/app@0.3.1
  - @autometa/config@0.1.20
  - @autometa/coordinator@0.3.1
  - @autometa/http@1.2.1
  - @autometa/jest-executor@0.4.1
  - @autometa/scopes@0.4.13
  - @autometa/test-builder@0.1.42

## 0.3.0

### Minor Changes

- 98d911f: feat: replace tsyringe with custom DI solution

### Patch Changes

- Updated dependencies [98d911f]
  - @autometa/jest-executor@0.4.0
  - @autometa/coordinator@0.3.0
  - @autometa/injection@0.1.0
  - @autometa/http@1.2.0
  - @autometa/app@0.3.0
  - @autometa/config@0.1.19
  - @autometa/scopes@0.4.12
  - @autometa/test-builder@0.1.41

## 0.2.59

### Patch Changes

- Updated dependencies [4bbe6fc]
  - @autometa/http@1.1.0

## 0.2.58

### Patch Changes

- Updated dependencies [3fe2ad4]
  - @autometa/errors@0.2.2
  - @autometa/app@0.2.4
  - @autometa/asserters@0.1.8
  - @autometa/config@0.1.18
  - @autometa/coordinator@0.2.12
  - @autometa/cucumber-expressions@0.3.11
  - @autometa/datetime@0.1.16
  - @autometa/events@0.2.10
  - @autometa/fixture-proxies@0.1.3
  - @autometa/gherkin@0.5.7
  - @autometa/http@1.0.14
  - @autometa/jest-executor@0.3.9
  - @autometa/phrases@0.1.12
  - @autometa/scopes@0.4.11
  - @autometa/test-builder@0.1.40

## 0.2.57

### Patch Changes

- Updated dependencies [3493bb6]
  - @autometa/errors@0.2.1
  - @autometa/app@0.2.3
  - @autometa/asserters@0.1.7
  - @autometa/config@0.1.17
  - @autometa/coordinator@0.2.11
  - @autometa/cucumber-expressions@0.3.10
  - @autometa/datetime@0.1.15
  - @autometa/events@0.2.9
  - @autometa/fixture-proxies@0.1.2
  - @autometa/gherkin@0.5.6
  - @autometa/http@1.0.13
  - @autometa/jest-executor@0.3.8
  - @autometa/phrases@0.1.11
  - @autometa/scopes@0.4.10
  - @autometa/test-builder@0.1.39

## 0.2.56

### Patch Changes

- e58c175: fix: expose 'getApp' di function

## 0.2.55

### Patch Changes

- Updated dependencies [eeccd7d]
  - @autometa/scopes@0.4.9
  - @autometa/coordinator@0.2.10
  - @autometa/jest-executor@0.3.7
  - @autometa/test-builder@0.1.38

## 0.2.54

### Patch Changes

- Updated dependencies [09ddb3c]
  - @autometa/jest-executor@0.3.6
  - @autometa/scopes@0.4.8
  - @autometa/coordinator@0.2.9
  - @autometa/test-builder@0.1.37

## 0.2.53

### Patch Changes

- @autometa/gherkin@0.5.5
- @autometa/scopes@0.4.7
- @autometa/test-builder@0.1.36
- @autometa/coordinator@0.2.8
- @autometa/events@0.2.8
- @autometa/jest-executor@0.3.5

## 0.2.52

### Patch Changes

- Updated dependencies [edf1819]
  - @autometa/scopes@0.4.6
  - @autometa/coordinator@0.2.7
  - @autometa/jest-executor@0.3.4
  - @autometa/test-builder@0.1.35

## 0.2.51

### Patch Changes

- 8ec0cdc: fix: allow whitelist for tracked types, don't auto-track World
- Updated dependencies [8ec0cdc]
  - @autometa/fixture-proxies@0.1.1
  - @autometa/app@0.2.2
  - @autometa/config@0.1.16
  - @autometa/coordinator@0.2.6
  - @autometa/http@1.0.12
  - @autometa/jest-executor@0.3.3
  - @autometa/scopes@0.4.5
  - @autometa/test-builder@0.1.34

## 0.2.50

### Patch Changes

- Updated dependencies [0c070cb]
  - @autometa/asserters@0.1.6
  - @autometa/app@0.2.1
  - @autometa/config@0.1.15
  - @autometa/coordinator@0.2.5
  - @autometa/cucumber-expressions@0.3.9
  - @autometa/datetime@0.1.14
  - @autometa/jest-executor@0.3.2
  - @autometa/phrases@0.1.10
  - @autometa/test-builder@0.1.33
  - @autometa/http@1.0.11
  - @autometa/scopes@0.4.4

## 0.2.49

### Patch Changes

- 6fe8f64: docs: improved typedocs on public interface
- Updated dependencies [6fe8f64]
  - @autometa/datetime@0.1.13
  - @autometa/gherkin@0.5.4
  - @autometa/scopes@0.4.3
  - @autometa/cucumber-expressions@0.3.8
  - @autometa/coordinator@0.2.4
  - @autometa/events@0.2.7
  - @autometa/jest-executor@0.3.1
  - @autometa/test-builder@0.1.32

## 0.2.48

### Patch Changes

- Updated dependencies [b5ce008]
- Updated dependencies [8f116d9]
  - @autometa/jest-executor@0.3.0
  - @autometa/errors@0.2.0
  - @autometa/app@0.2.0
  - @autometa/coordinator@0.2.3
  - @autometa/asserters@0.1.5
  - @autometa/config@0.1.14
  - @autometa/cucumber-expressions@0.3.7
  - @autometa/datetime@0.1.12
  - @autometa/events@0.2.6
  - @autometa/gherkin@0.5.3
  - @autometa/http@1.0.10
  - @autometa/phrases@0.1.9
  - @autometa/scopes@0.4.2
  - @autometa/test-builder@0.1.31

## 0.2.47

### Patch Changes

- Updated dependencies [a7b715a]
  - @autometa/http@1.0.9

## 0.2.46

### Patch Changes

- Updated dependencies [3390c77]
  - @autometa/http@1.0.8

## 0.2.45

### Patch Changes

- Updated dependencies [b992a2b]
  - @autometa/http@1.0.7

## 0.2.44

### Patch Changes

- Updated dependencies [469f0cb]
  - @autometa/http@1.0.6

## 0.2.43

### Patch Changes

- Updated dependencies [3a8b32f]
  - @autometa/http@1.0.5

## 0.2.42

### Patch Changes

- Updated dependencies [79a672d]
  - @autometa/http@1.0.4

## 0.2.41

### Patch Changes

- Updated dependencies [ef91448]
  - @autometa/http@1.0.3

## 0.2.40

### Patch Changes

- Updated dependencies [9870641]
  - @autometa/http@1.0.2

## 0.2.39

### Patch Changes

- Updated dependencies [4d8e52d]
  - @autometa/jest-executor@0.2.14
  - @autometa/coordinator@0.2.2

## 0.2.38

### Patch Changes

- Updated dependencies [e9a8dc8]
  - @autometa/http@1.0.1

## 0.2.37

### Patch Changes

- 8912822: fix: event logger should not log skipped hooks

## 0.2.36

### Patch Changes

- Updated dependencies [c7b973f]
  - @autometa/http@1.0.0

## 0.2.35

### Patch Changes

- Updated dependencies [815b324]
  - @autometa/http@0.1.2

## 0.2.34

### Patch Changes

- Updated dependencies [2ec3670]
  - @autometa/http@0.1.1

## 0.2.33

### Patch Changes

- 04ed85d: feat: added HTP client based on axios
- Updated dependencies [04ed85d]
  - @autometa/http@0.1.0
  - @autometa/cucumber-expressions@0.3.6
  - @autometa/bind-decorator@0.5.1
  - @autometa/jest-executor@0.2.13
  - @autometa/test-builder@0.1.30
  - @autometa/coordinator@0.2.1
  - @autometa/asserters@0.1.4
  - @autometa/datetime@0.1.11
  - @autometa/gherkin@0.5.2
  - @autometa/phrases@0.1.8
  - @autometa/config@0.1.13
  - @autometa/errors@0.1.4
  - @autometa/events@0.2.5
  - @autometa/scopes@0.4.1
  - @autometa/app@0.1.13

## 0.2.32

### Patch Changes

- Updated dependencies [de6dad7]
  - @autometa/coordinator@0.2.0
  - @autometa/scopes@0.4.0
  - @autometa/jest-executor@0.2.12
  - @autometa/test-builder@0.1.29

## 0.2.31

### Patch Changes

- Updated dependencies [020b205]
  - @autometa/cucumber-expressions@0.3.5
  - @autometa/scopes@0.3.6
  - @autometa/coordinator@0.1.28
  - @autometa/jest-executor@0.2.11
  - @autometa/test-builder@0.1.28

## 0.2.30

### Patch Changes

- Updated dependencies [bc3d616]
  - @autometa/cucumber-expressions@0.3.4
  - @autometa/scopes@0.3.5
  - @autometa/coordinator@0.1.27
  - @autometa/jest-executor@0.2.10
  - @autometa/test-builder@0.1.27

## 0.2.29

### Patch Changes

- Updated dependencies [f8b311e]
  - @autometa/cucumber-expressions@0.3.3
  - @autometa/scopes@0.3.4
  - @autometa/coordinator@0.1.26
  - @autometa/jest-executor@0.2.9
  - @autometa/test-builder@0.1.26

## 0.2.28

### Patch Changes

- Updated dependencies [6dd05a6]
  - @autometa/datetime@0.1.10
  - @autometa/cucumber-expressions@0.3.2
  - @autometa/scopes@0.3.3
  - @autometa/coordinator@0.1.25
  - @autometa/jest-executor@0.2.8
  - @autometa/test-builder@0.1.25

## 0.2.27

### Patch Changes

- 96d25f7: Fix: properly handle events as class, function or object

## 0.2.26

### Patch Changes

- 05597f0: Fix: attempt to read events from default export

## 0.2.25

### Patch Changes

- 4c0999a: Fix: events should differentiate local from node_module strings

## 0.2.24

### Patch Changes

- Updated dependencies [4b796f8]
  - @autometa/gherkin@0.5.1
  - @autometa/coordinator@0.1.24
  - @autometa/events@0.2.4
  - @autometa/jest-executor@0.2.7
  - @autometa/scopes@0.3.2
  - @autometa/test-builder@0.1.24

## 0.2.23

### Patch Changes

- Updated dependencies [4ee4e99]
  - @autometa/cucumber-expressions@0.3.1
  - @autometa/scopes@0.3.1
  - @autometa/app@0.1.12
  - @autometa/coordinator@0.1.23
  - @autometa/jest-executor@0.2.6
  - @autometa/test-builder@0.1.23
  - @autometa/config@0.1.12

## 0.2.22

### Patch Changes

- Updated dependencies [329c6b8]
  - @autometa/cucumber-expressions@0.3.0
  - @autometa/gherkin@0.5.0
  - @autometa/scopes@0.3.0
  - @autometa/coordinator@0.1.22
  - @autometa/events@0.2.3
  - @autometa/jest-executor@0.2.5
  - @autometa/test-builder@0.1.22

## 0.2.21

### Patch Changes

- Release Bump
- Updated dependencies
  - @autometa/cucumber-expressions@0.2.2
  - @autometa/jest-executor@0.2.4
  - @autometa/test-builder@0.1.21
  - @autometa/coordinator@0.1.21
  - @autometa/datetime@0.1.9
  - @autometa/phrases@0.1.7
  - @autometa/config@0.1.11
  - @autometa/scopes@0.2.20
  - @autometa/app@0.1.11

## 0.2.20

### Patch Changes

- a289cabb: Fix: missing case types for convert phrase
- Updated dependencies [85050386]
  - @autometa/jest-executor@0.2.3
  - @autometa/phrases@0.1.6
  - @autometa/coordinator@0.1.20
  - @autometa/app@0.1.10
  - @autometa/datetime@0.1.8
  - @autometa/scopes@0.2.19
  - @autometa/test-builder@0.1.20
  - @autometa/config@0.1.10
  - @autometa/cucumber-expressions@0.2.1

## 0.2.19

### Patch Changes

- fix: exporting event types
- Updated dependencies
  - @autometa/jest-executor@0.2.2
  - @autometa/test-builder@0.1.19
  - @autometa/coordinator@0.1.19
  - @autometa/events@0.2.2
  - @autometa/scopes@0.2.18

## 0.2.18

### Patch Changes

- 3672161c: Fix: export event option types
- Updated dependencies [3672161c]
  - @autometa/events@0.2.1
  - @autometa/coordinator@0.1.18
  - @autometa/jest-executor@0.2.1
  - @autometa/scopes@0.2.17
  - @autometa/test-builder@0.1.18

## 0.2.17

### Patch Changes

- Updated dependencies [51d88780]
  - @autometa/cucumber-expressions@0.2.0
  - @autometa/jest-executor@0.2.0
  - @autometa/events@0.2.0
  - @autometa/scopes@0.2.16
  - @autometa/coordinator@0.1.17
  - @autometa/test-builder@0.1.17

## 0.2.16

### Patch Changes

- 5b44aa88: Fix: miscalculated Levenshtein distance when comparing a gherkin step literal to a cucumber expression with a string expression
- Updated dependencies [5b44aa88]
  - @autometa/cucumber-expressions@0.1.10
  - @autometa/coordinator@0.1.16
  - @autometa/jest-executor@0.1.16
  - @autometa/scopes@0.2.15
  - @autometa/test-builder@0.1.16

## 0.2.15

### Patch Changes

- 4af1139a: Fix: fuzzy search for step names prints malformed strings
- Updated dependencies [4af1139a]
  - @autometa/cucumber-expressions@0.1.9
  - @autometa/coordinator@0.1.15
  - @autometa/jest-executor@0.1.15
  - @autometa/scopes@0.2.14
  - @autometa/test-builder@0.1.15

## 0.2.14

### Patch Changes

- 4bbb87e4: Fix: step search returns literal strings instead of expressions when no exact match is found
- Updated dependencies [4bbb87e4]
  - @autometa/cucumber-expressions@0.1.8
  - @autometa/scopes@0.2.13
  - @autometa/coordinator@0.1.14
  - @autometa/jest-executor@0.1.14
  - @autometa/test-builder@0.1.14

## 0.2.13

### Patch Changes

- ddbdb401: Fix: World object not resolving correctly with DI
- Updated dependencies [ddbdb401]
  - @autometa/app@0.1.9
  - @autometa/coordinator@0.1.13
  - @autometa/jest-executor@0.1.13
  - @autometa/scopes@0.2.12
  - @autometa/test-builder@0.1.13
  - @autometa/config@0.1.9

## 0.2.12

### Patch Changes

- 2cbc095e: Fix: skipped hooks causing failure badge to appear in logs
- Updated dependencies [2cbc095e]
  - @autometa/test-builder@0.1.12
  - @autometa/coordinator@0.1.12
  - @autometa/jest-executor@0.1.12

## 0.2.11

### Patch Changes

- 53f958e1: Fix: steps not executing onStepEnded event when an error was thrown
- Updated dependencies [53f958e1]
  - @autometa/jest-executor@0.1.11
  - @autometa/scopes@0.2.11
  - @autometa/app@0.1.8
  - @autometa/asserters@0.1.3
  - @autometa/config@0.1.8
  - @autometa/coordinator@0.1.11
  - @autometa/cucumber-expressions@0.1.7
  - @autometa/datetime@0.1.7
  - @autometa/errors@0.1.3
  - @autometa/events@0.1.6
  - @autometa/gherkin@0.4.5
  - @autometa/phrases@0.1.5
  - @autometa/test-builder@0.1.11
  - @autometa/types@0.4.1

## 0.2.10

### Patch Changes

- Fix: bad dist published
- Updated dependencies
  - @autometa/jest-executor@0.1.10
  - @autometa/test-builder@0.1.10
  - @autometa/coordinator@0.1.10
  - @autometa/config@0.1.7
  - @autometa/scopes@0.2.10
  - @autometa/app@0.1.7

## 0.2.9

### Patch Changes

- f167963f: Fix: typo in AutometaWorld 'dfromPhrase' -> 'fromPhrase'
- Updated dependencies [f167963f]
  - @autometa/app@0.1.6
  - @autometa/coordinator@0.1.9
  - @autometa/scopes@0.2.9
  - @autometa/test-builder@0.1.9
  - @autometa/config@0.1.6
  - @autometa/jest-executor@0.1.9

## 0.2.8

### Patch Changes

- 12bd4b1e: Fix(runner): Before Hook logging misaligned
- 12bd4b1e: fix: hooks not handling errors correctly
- Updated dependencies [12bd4b1e]
  - @autometa/errors@0.1.2
  - @autometa/scopes@0.2.8
  - @autometa/app@0.1.5
  - @autometa/asserters@0.1.2
  - @autometa/config@0.1.5
  - @autometa/coordinator@0.1.8
  - @autometa/cucumber-expressions@0.1.6
  - @autometa/datetime@0.1.6
  - @autometa/events@0.1.5
  - @autometa/gherkin@0.4.4
  - @autometa/jest-executor@0.1.8
  - @autometa/phrases@0.1.4
  - @autometa/test-builder@0.1.8

## 0.2.7

### Patch Changes

- ff45dc43: fix(jest-executor): step text was not correctly logged
- Updated dependencies [ff45dc43]
  - @autometa/jest-executor@0.1.7
  - @autometa/events@0.1.4
  - @autometa/coordinator@0.1.7
  - @autometa/scopes@0.2.7
  - @autometa/test-builder@0.1.7

## 0.2.6

### Patch Changes

- 29ed7239: fix(test-builder): onStepStart event not firing
- Updated dependencies [29ed7239]
  - @autometa/jest-executor@0.1.6
  - @autometa/test-builder@0.1.6
  - @autometa/gherkin@0.4.3
  - @autometa/events@0.1.3
  - @autometa/coordinator@0.1.6
  - @autometa/scopes@0.2.6

## 0.2.5

### Patch Changes

- 4a16497d: fix(scopes): hooks not executing without tag expressions
- Updated dependencies [4a16497d]
  - @autometa/scopes@0.2.5
  - @autometa/app@0.1.4
  - @autometa/coordinator@0.1.5
  - @autometa/jest-executor@0.1.5
  - @autometa/test-builder@0.1.5
  - @autometa/config@0.1.4

## 0.2.4

### Patch Changes

- 90ac3d9c: Bumping runner version

## 0.2.3

### Patch Changes

- e243e8b4: fix: globally scoped hooks not executing
- Updated dependencies [e243e8b4]
  - @autometa/jest-executor@0.1.4
  - @autometa/test-builder@0.1.4
  - @autometa/coordinator@0.1.4
  - @autometa/datetime@0.1.5
  - @autometa/scopes@0.2.4
  - @autometa/cucumber-expressions@0.1.5
  - @autometa/gherkin@0.4.2
  - @autometa/events@0.1.2

## 0.2.2

### Patch Changes

- Updated dependencies [0cc7f6aa]
  - @autometa/phrases@0.1.3
  - @autometa/app@0.1.3
  - @autometa/datetime@0.1.4
  - @autometa/scopes@0.2.3
  - @autometa/test-builder@0.1.3
  - @autometa/config@0.1.3
  - @autometa/coordinator@0.1.3
  - @autometa/jest-executor@0.1.3
  - @autometa/cucumber-expressions@0.1.4

## 0.2.1

### Patch Changes

- 44307a8f: Fixed incorrect build published

## 0.2.0

### Minor Changes

- 1d5f5ae3: Bump version

## 0.1.7

### Patch Changes

- 020527bd: bump package version

## 0.1.6

### Patch Changes

- c7e2e26d: fix: group logger skipped if not other event listeners defined

## 0.1.5

### Patch Changes

- e8f02f3a: Small bug fixes, unit test coverage, tag expressions
- e8f02f3a: fix: fixture decorator missing from runner exports
- Updated dependencies [e8f02f3a]
  - @autometa/gherkin@0.4.1
  - @autometa/phrases@0.1.2
  - @autometa/errors@0.1.1
  - @autometa/scopes@0.2.2
  - @autometa/app@0.1.2
  - @autometa/coordinator@0.1.2
  - @autometa/events@0.1.1
  - @autometa/jest-executor@0.1.2
  - @autometa/test-builder@0.1.2
  - @autometa/datetime@0.1.3
  - @autometa/asserters@0.1.1
  - @autometa/config@0.1.2
  - @autometa/cucumber-expressions@0.1.3

## 0.1.4

### Patch Changes

- fa4401e: fix: fixture decorator missing from runner exports

## 0.1.3

### Patch Changes

- Updated dependencies [a50e99e]
  - @autometa/datetime@0.1.2
  - @autometa/cucumber-expressions@0.1.2

## 0.1.2

### Patch Changes

- Updated dependencies [bf23fc4]
- Updated dependencies [bf23fc4]
  - @autometa/phrases@0.1.1
  - @autometa/datetime@0.1.1
  - @autometa/app@0.1.1
  - @autometa/scopes@0.2.1
  - @autometa/test-builder@0.1.1
  - @autometa/cucumber-expressions@0.1.1
  - @autometa/config@0.1.1
  - @autometa/coordinator@0.1.1
  - @autometa/jest-executor@0.1.1

## 0.1.1

### Patch Changes

- 531b421: Fix for runner not publishing to NPM

## 0.1.0

### Minor Changes

- 554b77e: Releasing packages

### Patch Changes

- Updated dependencies [554b77e]
  - @autometa/bind-decorator@0.5.0
  - @autometa/app@0.1.0
  - @autometa/asserters@0.1.0
  - @autometa/config@0.1.0
  - @autometa/coordinator@0.1.0
  - @autometa/cucumber-expressions@0.1.0
  - @autometa/datetime@0.1.0
  - @autometa/errors@0.1.0
  - @autometa/events@0.1.0
  - @autometa/gherkin@0.4.0
  - @autometa/jest-executor@0.1.0
  - @autometa/phrases@0.1.0
  - @autometa/scopes@0.2.0
  - @autometa/test-builder@0.1.0
  - @autometa/types@0.4.0
