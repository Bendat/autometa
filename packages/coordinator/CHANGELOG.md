# @autometa/coordinator

## 1.0.2

### Patch Changes

- Updated dependencies [d6abd7fce]
- Updated dependencies [a927bf181]
- Updated dependencies [75a7b0c4e]
- Updated dependencies [ef52d3a64]
- Updated dependencies [ef52d3a64]
- Updated dependencies [51892816c]
- Updated dependencies [e84a8f2b9]
  - @autometa/config@1.2.0
  - @autometa/executor@1.0.2
  - @autometa/scopes@1.1.0
  - @autometa/test-builder@1.0.2

## 1.0.1

### Patch Changes

- Updated dependencies [fcb7a4a7b]
- Updated dependencies [6b275fbba]
  - @autometa/config@1.1.0
  - @autometa/test-builder@1.0.1
  - @autometa/executor@1.0.1

## 1.0.0

### Major Changes

- 606deadc7: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.
- d771b31ed: `autometa run --standalone` now prints through the scenario view and the terminal report of `@autometa/messages`, from the event bus, as the run goes. A scenario's block is written when the scenario ends: a scenario that passed is one line, a scenario that did not pass lists its steps with the error under the step that failed, a code frame of your own code, the feature file and line of the failing step, and the number of Autometa frames that were hidden. A scenario that is skipped or pending says why after its name (`(skipped: no-steps)`, `(pending: dry run)`), a flaky pass says `(flaky: passed on attempt 2 of 3)` and lists what the earlier attempts failed with, and a feature that cannot be loaded or placed is printed under its own name. The summary line, the hook-failure lines, the counts and the exit codes are as before. The `Step implementation` heading is gone: the file, line and column of the code frame stand in its place. See the new [terminal output](https://github.com/Bendat/autometa/blob/main/documentation/website/docs/reference/technical/terminal-output.md) page and "Reading a failed scenario" in the CLI reference.

  Breaking changes:

  - `@autometa/cli`: the standalone runtime's `HierarchicalReporter`, the `RuntimeReporter` interface and its event types, the `reporters` and `reporter.hierarchical` options of `runFeatures` and `createCliRuntime`, the buffered and immediate hierarchical logs and the old error renderers are removed. Write an event listener (`registerTestListener`) instead of a reporter.
  - `@autometa/config`: `reporting.hierarchical` is removed from the schema, so it is an unknown key (AM1004). `reporting.terminal.logs` (`"auto"`, `"all"` or `"failed"`) is added.
  - `@autometa/executor`, `@autometa/coordinator`, `@autometa/runner` and `@autometa/autometa`: `HookLogEvent`, `HookLogListener` and the other `HookLog*` types, and the `hookLogger` option of `registerFeaturePlan`, `coordinateFeature` and the runner's feature coordination, are removed (`@autometa/autometa` no longer re-exports the types).
  - `@autometa/scopes`: `HookContext.log` is removed. It was only provided to hooks of the standalone runtime through `hookLogger`. The `log` of a suite-tree hook or step is not affected.

  `@autometa/messages` exports `toViewError` and `createRelativiser` from `/view`, adds `TerminalReport.failure(name, error)` for a failure that belongs to no scenario, and `TerminalReportOptions.attemptsAllowed` so that a flaky pass can say how many attempts it was allowed. The report omits the duration of a scenario that never ran, and shows the values of an outline row after the name of a row that passed.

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

### Patch Changes

- 8c26bb0f5: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/autometa` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- 0c8261b34: The built files of every package now carry source maps that lead back to the right lines of the source. They were tens of lines off, because the shared build configuration ran Rollup over each bundle after esbuild (`treeshake: true`) and the maps Rollup wrote did not follow the code it moved. A code frame, the `Step definition file:line` of a failing step, a hook's call site and the stack of an error read from an installed package could name a neighbouring line. The build now leaves Rollup out (esbuild still drops what a bundle does not use) and shims `import.meta.url` in the `.cjs` files, so the output differs from before only in being a little larger (a few percent for most packages) and in the maps being correct. `@autometa/executor` and `@autometa/project` also find the tag-expression parser in the CommonJS build, where the package hands over its own `module.exports` as `default`.
- c341ae79b: Roll prerelease tag to rc.1+ for the v1 rewrite packages (rc2 drop).
- Updated dependencies [c49c8c8c0]
- Updated dependencies [30858f253]
- Updated dependencies [9cc83f46c]
- Updated dependencies [8c26bb0f5]
- Updated dependencies [357705477]
- Updated dependencies [3e86a3ca6]
- Updated dependencies [3e86a3ca6]
- Updated dependencies [7fbd41886]
- Updated dependencies [89999cbd2]
- Updated dependencies [640904e0e]
- Updated dependencies [8b7d92250]
- Updated dependencies [38e95ae63]
- Updated dependencies [1c51467a0]
- Updated dependencies [72786509d]
- Updated dependencies [051d8e0bb]
- Updated dependencies [3e1d421eb]
- Updated dependencies [5d7ccb7d4]
- Updated dependencies [15e4d84f5]
- Updated dependencies [15e4d84f5]
- Updated dependencies [faa0ba0ff]
- Updated dependencies [0c8261b34]
- Updated dependencies [897d8a142]
- Updated dependencies [8ededb1ed]
- Updated dependencies [1dde2163b]
- Updated dependencies [f89d6e706]
- Updated dependencies [feb820939]
- Updated dependencies [6c0c368a1]
- Updated dependencies [92575f131]
- Updated dependencies [53fa9cae8]
- Updated dependencies [5b1e84a01]
- Updated dependencies [db39610bf]
- Updated dependencies [98d48189e]
- Updated dependencies [cb26b5ed1]
- Updated dependencies [018f686e4]
- Updated dependencies [2b75f8c5a]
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
- Updated dependencies [5eb7f5b3e]
- Updated dependencies [5b1e84a01]
- Updated dependencies [3bcffc028]
- Updated dependencies [fad9ab442]
- Updated dependencies [018f686e4]
- Updated dependencies [605c0fbe2]
- Updated dependencies [4705c95d1]
- Updated dependencies [83e7efb78]
- Updated dependencies [2c356adfd]
- Updated dependencies [5462ca51f]
- Updated dependencies [39a36a488]
- Updated dependencies [8e582d99e]
- Updated dependencies [b124a885e]
- Updated dependencies [88baf72cf]
- Updated dependencies [0a982efbd]
- Updated dependencies [e5c286b09]
- Updated dependencies [51411ed5f]
- Updated dependencies [602da8b46]
- Updated dependencies [f46b07b90]
- Updated dependencies [212793aa2]
- Updated dependencies [08bc1c0aa]
- Updated dependencies [194871e06]
- Updated dependencies [62390c4bd]
- Updated dependencies [9bdf2b6b4]
- Updated dependencies [8be7c3be0]
- Updated dependencies [68e4c4abb]
- Updated dependencies [5df1a4541]
- Updated dependencies [606deadc7]
- Updated dependencies [4402c7a3b]
- Updated dependencies [4c2efd592]
- Updated dependencies [0d23fe30e]
- Updated dependencies [465813ecc]
- Updated dependencies [521a6576d]
- Updated dependencies [83dceff75]
- Updated dependencies [da5065e59]
- Updated dependencies [8e66873a4]
- Updated dependencies [358fde4db]
- Updated dependencies [c341ae79b]
- Updated dependencies [7b7a19866]
- Updated dependencies [7b7a19866]
- Updated dependencies [e6b5f88c7]
- Updated dependencies [9b341eb21]
- Updated dependencies [68db3062d]
- Updated dependencies [459a7f7b8]
- Updated dependencies [7c36d9be7]
- Updated dependencies [49bd2d10d]
- Updated dependencies [52ebafc0b]
- Updated dependencies [8ee6e82c2]
- Updated dependencies [2421ce209]
- Updated dependencies [443b009ac]
- Updated dependencies [dc81f1cfa]
- Updated dependencies [ae247cbec]
- Updated dependencies [ac376fade]
- Updated dependencies [1a59ea2ee]
- Updated dependencies [7fceebdc9]
- Updated dependencies [ae3b5d3ee]
- Updated dependencies [f8bfa32bc]
- Updated dependencies [3dc28696f]
- Updated dependencies [c5b0b06fe]
- Updated dependencies [d85bc5a91]
- Updated dependencies [d771b31ed]
- Updated dependencies [1b12183df]
- Updated dependencies [f2a58eef6]
- Updated dependencies [539341a9c]
- Updated dependencies [8584f0baf]
- Updated dependencies [f545199e5]
- Updated dependencies [444d3d531]
- Updated dependencies [0066796c6]
- Updated dependencies [f6a6af76b]
- Updated dependencies [202ccae63]
- Updated dependencies [5c402dae9]
- Updated dependencies [6eec473b8]
- Updated dependencies [3e5950326]
- Updated dependencies [6dab5d9ba]
- Updated dependencies [7fbf2772e]
- Updated dependencies [1bd3dbe54]
- Updated dependencies [f6871287f]
- Updated dependencies [7358725fd]
- Updated dependencies [9bdf2b6b4]
- Updated dependencies [09aae0fa0]
- Updated dependencies [eba2474dc]
- Updated dependencies [95f00d073]
- Updated dependencies [7d190df36]
- Updated dependencies [96e00ad0a]
- Updated dependencies [041df415d]
- Updated dependencies [39896e93e]
- Updated dependencies [a70fb8723]
- Updated dependencies [5289b99c1]
- Updated dependencies [e7ac67526]
  - @autometa/executor@1.0.0
  - @autometa/config@1.0.0
  - @autometa/scopes@1.0.0
  - @autometa/errors@1.0.0
  - @autometa/gherkin@1.0.0
  - @autometa/test-builder@1.0.0

## 1.0.0-rc.6

### Major Changes

- 606deadc7: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.
- d771b31ed: `autometa run --standalone` now prints through the scenario view and the terminal report of `@autometa/messages`, from the event bus, as the run goes. A scenario's block is written when the scenario ends: a scenario that passed is one line, a scenario that did not pass lists its steps with the error under the step that failed, a code frame of your own code, the feature file and line of the failing step, and the number of Autometa frames that were hidden. A scenario that is skipped or pending says why after its name (`(skipped: no-steps)`, `(pending: dry run)`), a flaky pass says `(flaky: passed on attempt 2 of 3)` and lists what the earlier attempts failed with, and a feature that cannot be loaded or placed is printed under its own name. The summary line, the hook-failure lines, the counts and the exit codes are as before. The `Step implementation` heading is gone: the file, line and column of the code frame stand in its place. See the new [terminal output](https://github.com/Bendat/autometa/blob/main/documentation/website/docs/reference/technical/terminal-output.md) page and "Reading a failed scenario" in the CLI reference.

  Breaking changes:

  - `@autometa/cli`: the standalone runtime's `HierarchicalReporter`, the `RuntimeReporter` interface and its event types, the `reporters` and `reporter.hierarchical` options of `runFeatures` and `createCliRuntime`, the buffered and immediate hierarchical logs and the old error renderers are removed. Write an event listener (`registerTestListener`) instead of a reporter.
  - `@autometa/config`: `reporting.hierarchical` is removed from the schema, so it is an unknown key (AM1004). `reporting.terminal.logs` (`"auto"`, `"all"` or `"failed"`) is added.
  - `@autometa/executor`, `@autometa/coordinator`, `@autometa/runner` and `@autometa/autometa`: `HookLogEvent`, `HookLogListener` and the other `HookLog*` types, and the `hookLogger` option of `registerFeaturePlan`, `coordinateFeature` and the runner's feature coordination, are removed (`@autometa/autometa` no longer re-exports the types).
  - `@autometa/scopes`: `HookContext.log` is removed. It was only provided to hooks of the standalone runtime through `hookLogger`. The `log` of a suite-tree hook or step is not affected.

  `@autometa/messages` exports `toViewError` and `createRelativiser` from `/view`, adds `TerminalReport.failure(name, error)` for a failure that belongs to no scenario, and `TerminalReportOptions.attemptsAllowed` so that a flaky pass can say how many attempts it was allowed. The report omits the duration of a scenario that never ran, and shows the values of an outline row after the name of a row that passed.

### Patch Changes

- 8c26bb0f5: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/autometa` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- 0c8261b34: The built files of every package now carry source maps that lead back to the right lines of the source. They were tens of lines off, because the shared build configuration ran Rollup over each bundle after esbuild (`treeshake: true`) and the maps Rollup wrote did not follow the code it moved. A code frame, the `Step definition file:line` of a failing step, a hook's call site and the stack of an error read from an installed package could name a neighbouring line. The build now leaves Rollup out (esbuild still drops what a bundle does not use) and shims `import.meta.url` in the `.cjs` files, so the output differs from before only in being a little larger (a few percent for most packages) and in the maps being correct. `@autometa/executor` and `@autometa/project` also find the tag-expression parser in the CommonJS build, where the package hands over its own `module.exports` as `default`.
- Updated dependencies [30858f253]
- Updated dependencies [9cc83f46c]
- Updated dependencies [8c26bb0f5]
- Updated dependencies [357705477]
- Updated dependencies [7fbd41886]
- Updated dependencies [89999cbd2]
- Updated dependencies [640904e0e]
- Updated dependencies [8b7d92250]
- Updated dependencies [38e95ae63]
- Updated dependencies [1c51467a0]
- Updated dependencies [72786509d]
- Updated dependencies [051d8e0bb]
- Updated dependencies [3e1d421eb]
- Updated dependencies [5d7ccb7d4]
- Updated dependencies [15e4d84f5]
- Updated dependencies [15e4d84f5]
- Updated dependencies [faa0ba0ff]
- Updated dependencies [0c8261b34]
- Updated dependencies [897d8a142]
- Updated dependencies [8ededb1ed]
- Updated dependencies [1dde2163b]
- Updated dependencies [f89d6e706]
- Updated dependencies [feb820939]
- Updated dependencies [6c0c368a1]
- Updated dependencies [92575f131]
- Updated dependencies [53fa9cae8]
- Updated dependencies [5b1e84a01]
- Updated dependencies [db39610bf]
- Updated dependencies [98d48189e]
- Updated dependencies [cb26b5ed1]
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
- Updated dependencies [5eb7f5b3e]
- Updated dependencies [5b1e84a01]
- Updated dependencies [3bcffc028]
- Updated dependencies [fad9ab442]
- Updated dependencies [018f686e4]
- Updated dependencies [605c0fbe2]
- Updated dependencies [4705c95d1]
- Updated dependencies [83e7efb78]
- Updated dependencies [2c356adfd]
- Updated dependencies [5462ca51f]
- Updated dependencies [39a36a488]
- Updated dependencies [8e582d99e]
- Updated dependencies [b124a885e]
- Updated dependencies [88baf72cf]
- Updated dependencies [0a982efbd]
- Updated dependencies [51411ed5f]
- Updated dependencies [212793aa2]
- Updated dependencies [08bc1c0aa]
- Updated dependencies [62390c4bd]
- Updated dependencies [8be7c3be0]
- Updated dependencies [68e4c4abb]
- Updated dependencies [5df1a4541]
- Updated dependencies [606deadc7]
- Updated dependencies [4402c7a3b]
- Updated dependencies [4c2efd592]
- Updated dependencies [0d23fe30e]
- Updated dependencies [465813ecc]
- Updated dependencies [521a6576d]
- Updated dependencies [83dceff75]
- Updated dependencies [da5065e59]
- Updated dependencies [8e66873a4]
- Updated dependencies [358fde4db]
- Updated dependencies [7b7a19866]
- Updated dependencies [7b7a19866]
- Updated dependencies [e6b5f88c7]
- Updated dependencies [9b341eb21]
- Updated dependencies [68db3062d]
- Updated dependencies [459a7f7b8]
- Updated dependencies [7c36d9be7]
- Updated dependencies [49bd2d10d]
- Updated dependencies [52ebafc0b]
- Updated dependencies [8ee6e82c2]
- Updated dependencies [2421ce209]
- Updated dependencies [443b009ac]
- Updated dependencies [dc81f1cfa]
- Updated dependencies [ae247cbec]
- Updated dependencies [ac376fade]
- Updated dependencies [1a59ea2ee]
- Updated dependencies [7fceebdc9]
- Updated dependencies [ae3b5d3ee]
- Updated dependencies [f8bfa32bc]
- Updated dependencies [3dc28696f]
- Updated dependencies [c5b0b06fe]
- Updated dependencies [d85bc5a91]
- Updated dependencies [d771b31ed]
- Updated dependencies [1b12183df]
- Updated dependencies [f2a58eef6]
- Updated dependencies [539341a9c]
- Updated dependencies [8584f0baf]
- Updated dependencies [f545199e5]
- Updated dependencies [444d3d531]
- Updated dependencies [0066796c6]
- Updated dependencies [f6a6af76b]
- Updated dependencies [202ccae63]
- Updated dependencies [5c402dae9]
- Updated dependencies [6eec473b8]
- Updated dependencies [3e5950326]
- Updated dependencies [6dab5d9ba]
- Updated dependencies [7fbf2772e]
- Updated dependencies [f6871287f]
- Updated dependencies [09aae0fa0]
- Updated dependencies [eba2474dc]
- Updated dependencies [95f00d073]
- Updated dependencies [7d190df36]
- Updated dependencies [96e00ad0a]
- Updated dependencies [041df415d]
- Updated dependencies [a70fb8723]
- Updated dependencies [5289b99c1]
- Updated dependencies [e7ac67526]
  - @autometa/executor@1.0.0-rc.6
  - @autometa/config@1.0.0-rc.5
  - @autometa/scopes@1.0.0-rc.3
  - @autometa/errors@1.0.0-rc.3
  - @autometa/gherkin@1.0.0-rc.3
  - @autometa/test-builder@1.0.0-rc.5

## 1.0.0-rc.5

### Patch Changes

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
  - @autometa/errors@1.0.0-rc.2
  - @autometa/executor@1.0.0-rc.2
  - @autometa/gherkin@1.0.0-rc.2
  - @autometa/config@1.0.0-rc.2
  - @autometa/test-builder@1.0.0-rc.2

## 1.0.0-rc.1

### Patch Changes

- Roll prerelease tag to rc.1+ for the v1 rewrite packages (rc2 drop).
- Updated dependencies
  - @autometa/config@1.0.0-rc.1
  - @autometa/errors@1.0.0-rc.1
  - @autometa/executor@1.0.0-rc.1
  - @autometa/gherkin@1.0.0-rc.1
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
  - @autometa/errors@1.0.0-rc.0
  - @autometa/executor@1.0.0-rc.0
  - @autometa/gherkin@1.0.0-rc.0
  - @autometa/scopes@1.0.0-rc.0
  - @autometa/test-builder@1.0.0-rc.0

## 0.3.33

### Patch Changes

- Updated dependencies [11859b0]
  - @autometa/jest-executor@0.6.4

## 0.3.32

### Patch Changes

- Updated dependencies [57e6e0e]
  - @autometa/jest-executor@0.6.3

## 0.3.31

### Patch Changes

- Updated dependencies [8df323c]
  - @autometa/jest-executor@0.6.2
  - @autometa/app@0.4.2
  - @autometa/gherkin@0.7.2
  - @autometa/scopes@0.7.2
  - @autometa/test-builder@0.4.2
  - @autometa/config@0.1.27
  - @autometa/events@0.3.2

## 0.3.30

### Patch Changes

- Updated dependencies [da669a3]
  - @autometa/jest-executor@0.6.1
  - @autometa/app@0.4.1
  - @autometa/config@0.1.26
  - @autometa/scopes@0.7.1
  - @autometa/test-builder@0.4.1
  - @autometa/gherkin@0.7.1
  - @autometa/events@0.3.1

## 0.3.29

### Patch Changes

- Updated dependencies [7440e9f]
  - @autometa/jest-executor@0.6.0
  - @autometa/test-builder@0.4.0
  - @autometa/gherkin@0.7.0
  - @autometa/events@0.3.0
  - @autometa/scopes@0.7.0
  - @autometa/app@0.4.0
  - @autometa/config@0.1.25

## 0.3.28

### Patch Changes

- Updated dependencies [205ee3b]
  - @autometa/gherkin@0.6.15
  - @autometa/events@0.2.27
  - @autometa/jest-executor@0.5.10
  - @autometa/scopes@0.6.6
  - @autometa/test-builder@0.3.8

## 0.3.27

### Patch Changes

- Updated dependencies [bc46a37]
  - @autometa/test-builder@0.3.7
  - @autometa/jest-executor@0.5.9

## 0.3.26

### Patch Changes

- Updated dependencies [23dacf2]
  - @autometa/jest-executor@0.5.8
  - @autometa/test-builder@0.3.6

## 0.3.25

### Patch Changes

- Updated dependencies [1d3f84e]
  - @autometa/app@0.3.5
  - @autometa/config@0.1.24
  - @autometa/jest-executor@0.5.7
  - @autometa/scopes@0.6.5
  - @autometa/test-builder@0.3.5

## 0.3.24

### Patch Changes

- Updated dependencies [6e2203c]
  - @autometa/jest-executor@0.5.6
  - @autometa/gherkin@0.6.14
  - @autometa/events@0.2.26
  - @autometa/scopes@0.6.4
  - @autometa/test-builder@0.3.4

## 0.3.23

### Patch Changes

- Updated dependencies [f7fb5ae]
  - @autometa/jest-executor@0.5.5

## 0.3.22

### Patch Changes

- Updated dependencies [ba8c1f7]
  - @autometa/jest-executor@0.5.4

## 0.3.21

### Patch Changes

- Updated dependencies [bf6e5dd]
  - @autometa/gherkin@0.6.13
  - @autometa/events@0.2.25
  - @autometa/jest-executor@0.5.3
  - @autometa/scopes@0.6.3
  - @autometa/test-builder@0.3.3

## 0.3.20

### Patch Changes

- Updated dependencies [c9cc41c]
  - @autometa/test-builder@0.3.2
  - @autometa/gherkin@0.6.12
  - @autometa/jest-executor@0.5.2
  - @autometa/events@0.2.24
  - @autometa/scopes@0.6.2

## 0.3.19

### Patch Changes

- Updated dependencies [be770fc]
  - @autometa/jest-executor@0.5.1
  - @autometa/gherkin@0.6.11
  - @autometa/events@0.2.23
  - @autometa/scopes@0.6.1
  - @autometa/test-builder@0.3.1

## 0.3.18

### Patch Changes

- Updated dependencies [884c9dd]
  - @autometa/jest-executor@0.5.0
  - @autometa/test-builder@0.3.0
  - @autometa/scopes@0.6.0

## 0.3.17

### Patch Changes

- Updated dependencies [7a2a8ba]
  - @autometa/jest-executor@0.4.17

## 0.3.16

### Patch Changes

- Updated dependencies [74f7d30]
  - @autometa/jest-executor@0.4.16

## 0.3.15

### Patch Changes

- Updated dependencies [51ad241]
  - @autometa/gherkin@0.6.10
  - @autometa/events@0.2.22
  - @autometa/jest-executor@0.4.15
  - @autometa/scopes@0.5.12
  - @autometa/test-builder@0.2.13

## 0.3.14

### Patch Changes

- @autometa/gherkin@0.6.9
- @autometa/scopes@0.5.11
- @autometa/test-builder@0.2.12
- @autometa/events@0.2.21
- @autometa/jest-executor@0.4.14

## 0.3.13

### Patch Changes

- Updated dependencies [4e78dc4]
  - @autometa/scopes@0.5.10
  - @autometa/jest-executor@0.4.13
  - @autometa/test-builder@0.2.11

## 0.3.12

### Patch Changes

- Updated dependencies [7a10612]
  - @autometa/scopes@0.5.9
  - @autometa/jest-executor@0.4.12
  - @autometa/test-builder@0.2.10

## 0.3.11

### Patch Changes

- @autometa/app@0.3.4
- @autometa/jest-executor@0.4.11
- @autometa/gherkin@0.6.8
- @autometa/scopes@0.5.8
- @autometa/test-builder@0.2.9
- @autometa/config@0.1.23
- @autometa/events@0.2.20

## 0.3.10

### Patch Changes

- Updated dependencies [536004e]
- Updated dependencies [bac2661]
  - @autometa/app@0.3.3
  - @autometa/jest-executor@0.4.10
  - @autometa/gherkin@0.6.7
  - @autometa/scopes@0.5.7
  - @autometa/test-builder@0.2.8
  - @autometa/config@0.1.22
  - @autometa/events@0.2.19

## 0.3.9

### Patch Changes

- @autometa/gherkin@0.6.6
- @autometa/scopes@0.5.6
- @autometa/test-builder@0.2.7
- @autometa/events@0.2.18
- @autometa/jest-executor@0.4.9

## 0.3.8

### Patch Changes

- @autometa/gherkin@0.6.5
- @autometa/scopes@0.5.5
- @autometa/test-builder@0.2.6
- @autometa/events@0.2.17
- @autometa/jest-executor@0.4.8

## 0.3.7

### Patch Changes

- @autometa/gherkin@0.6.4
- @autometa/scopes@0.5.4
- @autometa/test-builder@0.2.5
- @autometa/events@0.2.16
- @autometa/jest-executor@0.4.7

## 0.3.6

### Patch Changes

- Updated dependencies
  - @autometa/gherkin@0.6.3
  - @autometa/scopes@0.5.3
  - @autometa/test-builder@0.2.4
  - @autometa/events@0.2.15
  - @autometa/jest-executor@0.4.6

## 0.3.5

### Patch Changes

- @autometa/gherkin@0.6.2
- @autometa/scopes@0.5.2
- @autometa/test-builder@0.2.3
- @autometa/events@0.2.14
- @autometa/jest-executor@0.4.5

## 0.3.4

### Patch Changes

- @autometa/gherkin@0.6.1
- @autometa/scopes@0.5.1
- @autometa/test-builder@0.2.2
- @autometa/events@0.2.13
- @autometa/jest-executor@0.4.4

## 0.3.3

### Patch Changes

- Updated dependencies [7e9d2bc]
  - @autometa/gherkin@0.6.0
  - @autometa/scopes@0.5.0
  - @autometa/test-builder@0.2.1
  - @autometa/events@0.2.12
  - @autometa/jest-executor@0.4.3

## 0.3.2

### Patch Changes

- Updated dependencies [d563916]
  - @autometa/test-builder@0.2.0
  - @autometa/gherkin@0.5.8
  - @autometa/scopes@0.4.14
  - @autometa/jest-executor@0.4.2
  - @autometa/app@0.3.2
  - @autometa/events@0.2.11
  - @autometa/config@0.1.21

## 0.3.1

### Patch Changes

- Updated dependencies [6c4bb8d]
  - @autometa/app@0.3.1
  - @autometa/config@0.1.20
  - @autometa/jest-executor@0.4.1
  - @autometa/scopes@0.4.13
  - @autometa/test-builder@0.1.42

## 0.3.0

### Minor Changes

- 98d911f: feat: replace tsyringe with custom DI solution

### Patch Changes

- Updated dependencies [98d911f]
  - @autometa/jest-executor@0.4.0
  - @autometa/app@0.3.0
  - @autometa/config@0.1.19
  - @autometa/scopes@0.4.12
  - @autometa/test-builder@0.1.41

## 0.2.12

### Patch Changes

- Updated dependencies [3fe2ad4]
  - @autometa/errors@0.2.2
  - @autometa/app@0.2.4
  - @autometa/asserters@0.1.8
  - @autometa/config@0.1.18
  - @autometa/events@0.2.10
  - @autometa/gherkin@0.5.7
  - @autometa/jest-executor@0.3.9
  - @autometa/scopes@0.4.11
  - @autometa/test-builder@0.1.40

## 0.2.11

### Patch Changes

- Updated dependencies [3493bb6]
  - @autometa/errors@0.2.1
  - @autometa/app@0.2.3
  - @autometa/asserters@0.1.7
  - @autometa/config@0.1.17
  - @autometa/events@0.2.9
  - @autometa/gherkin@0.5.6
  - @autometa/jest-executor@0.3.8
  - @autometa/scopes@0.4.10
  - @autometa/test-builder@0.1.39

## 0.2.10

### Patch Changes

- Updated dependencies [eeccd7d]
  - @autometa/scopes@0.4.9
  - @autometa/jest-executor@0.3.7
  - @autometa/test-builder@0.1.38

## 0.2.9

### Patch Changes

- Updated dependencies [09ddb3c]
  - @autometa/jest-executor@0.3.6
  - @autometa/scopes@0.4.8
  - @autometa/test-builder@0.1.37

## 0.2.8

### Patch Changes

- @autometa/gherkin@0.5.5
- @autometa/scopes@0.4.7
- @autometa/test-builder@0.1.36
- @autometa/events@0.2.8
- @autometa/jest-executor@0.3.5

## 0.2.7

### Patch Changes

- Updated dependencies [edf1819]
  - @autometa/scopes@0.4.6
  - @autometa/jest-executor@0.3.4
  - @autometa/test-builder@0.1.35

## 0.2.6

### Patch Changes

- Updated dependencies [8ec0cdc]
  - @autometa/app@0.2.2
  - @autometa/config@0.1.16
  - @autometa/jest-executor@0.3.3
  - @autometa/scopes@0.4.5
  - @autometa/test-builder@0.1.34

## 0.2.5

### Patch Changes

- Updated dependencies [0c070cb]
  - @autometa/asserters@0.1.6
  - @autometa/app@0.2.1
  - @autometa/config@0.1.15
  - @autometa/jest-executor@0.3.2
  - @autometa/test-builder@0.1.33
  - @autometa/scopes@0.4.4

## 0.2.4

### Patch Changes

- Updated dependencies [6fe8f64]
  - @autometa/gherkin@0.5.4
  - @autometa/scopes@0.4.3
  - @autometa/events@0.2.7
  - @autometa/jest-executor@0.3.1
  - @autometa/test-builder@0.1.32

## 0.2.3

### Patch Changes

- Updated dependencies [b5ce008]
- Updated dependencies [8f116d9]
  - @autometa/jest-executor@0.3.0
  - @autometa/errors@0.2.0
  - @autometa/app@0.2.0
  - @autometa/asserters@0.1.5
  - @autometa/config@0.1.14
  - @autometa/events@0.2.6
  - @autometa/gherkin@0.5.3
  - @autometa/scopes@0.4.2
  - @autometa/test-builder@0.1.31

## 0.2.2

### Patch Changes

- Updated dependencies [4d8e52d]
  - @autometa/jest-executor@0.2.14

## 0.2.1

### Patch Changes

- 04ed85d: feat: added HTP client based on axios
- Updated dependencies [04ed85d]
  - @autometa/jest-executor@0.2.13
  - @autometa/test-builder@0.1.30
  - @autometa/asserters@0.1.4
  - @autometa/gherkin@0.5.2
  - @autometa/config@0.1.13
  - @autometa/errors@0.1.4
  - @autometa/events@0.2.5
  - @autometa/scopes@0.4.1
  - @autometa/app@0.1.13

## 0.2.0

### Minor Changes

- de6dad7: Feat: Expressions are now loaded using config

### Patch Changes

- Updated dependencies [de6dad7]
  - @autometa/scopes@0.4.0
  - @autometa/jest-executor@0.2.12
  - @autometa/test-builder@0.1.29

## 0.1.28

### Patch Changes

- @autometa/scopes@0.3.6
- @autometa/jest-executor@0.2.11
- @autometa/test-builder@0.1.28

## 0.1.27

### Patch Changes

- @autometa/scopes@0.3.5
- @autometa/jest-executor@0.2.10
- @autometa/test-builder@0.1.27

## 0.1.26

### Patch Changes

- @autometa/scopes@0.3.4
- @autometa/jest-executor@0.2.9
- @autometa/test-builder@0.1.26

## 0.1.25

### Patch Changes

- @autometa/scopes@0.3.3
- @autometa/jest-executor@0.2.8
- @autometa/test-builder@0.1.25

## 0.1.24

### Patch Changes

- Updated dependencies [4b796f8]
  - @autometa/gherkin@0.5.1
  - @autometa/events@0.2.4
  - @autometa/jest-executor@0.2.7
  - @autometa/scopes@0.3.2
  - @autometa/test-builder@0.1.24

## 0.1.23

### Patch Changes

- Updated dependencies [4ee4e99]
  - @autometa/scopes@0.3.1
  - @autometa/app@0.1.12
  - @autometa/jest-executor@0.2.6
  - @autometa/test-builder@0.1.23
  - @autometa/config@0.1.12

## 0.1.22

### Patch Changes

- Updated dependencies [329c6b8]
  - @autometa/gherkin@0.5.0
  - @autometa/scopes@0.3.0
  - @autometa/events@0.2.3
  - @autometa/jest-executor@0.2.5
  - @autometa/test-builder@0.1.22

## 0.1.21

### Patch Changes

- Release Bump
- Updated dependencies
  - @autometa/jest-executor@0.2.4
  - @autometa/test-builder@0.1.21
  - @autometa/config@0.1.11
  - @autometa/scopes@0.2.20
  - @autometa/app@0.1.11

## 0.1.20

### Patch Changes

- Updated dependencies [85050386]
  - @autometa/jest-executor@0.2.3
  - @autometa/app@0.1.10
  - @autometa/scopes@0.2.19
  - @autometa/test-builder@0.1.20
  - @autometa/config@0.1.10

## 0.1.19

### Patch Changes

- fix: exporting event types
- Updated dependencies
  - @autometa/jest-executor@0.2.2
  - @autometa/test-builder@0.1.19
  - @autometa/events@0.2.2
  - @autometa/scopes@0.2.18

## 0.1.18

### Patch Changes

- Updated dependencies [3672161c]
  - @autometa/events@0.2.1
  - @autometa/jest-executor@0.2.1
  - @autometa/scopes@0.2.17
  - @autometa/test-builder@0.1.18

## 0.1.17

### Patch Changes

- Updated dependencies [51d88780]
  - @autometa/jest-executor@0.2.0
  - @autometa/events@0.2.0
  - @autometa/scopes@0.2.16
  - @autometa/test-builder@0.1.17

## 0.1.16

### Patch Changes

- 5b44aa88: Fix: miscalculated Levenshtein distance when comparing a gherkin step literal to a cucumber expression with a string expression
- Updated dependencies [5b44aa88]
  - @autometa/jest-executor@0.1.16
  - @autometa/scopes@0.2.15
  - @autometa/test-builder@0.1.16

## 0.1.15

### Patch Changes

- 4af1139a: Fix: fuzzy search for step names prints malformed strings
- Updated dependencies [4af1139a]
  - @autometa/jest-executor@0.1.15
  - @autometa/scopes@0.2.14
  - @autometa/test-builder@0.1.15

## 0.1.14

### Patch Changes

- Updated dependencies [4bbb87e4]
  - @autometa/scopes@0.2.13
  - @autometa/jest-executor@0.1.14
  - @autometa/test-builder@0.1.14

## 0.1.13

### Patch Changes

- ddbdb401: Fix: World object not resolving correctly with DI
- Updated dependencies [ddbdb401]
  - @autometa/app@0.1.9
  - @autometa/jest-executor@0.1.13
  - @autometa/scopes@0.2.12
  - @autometa/test-builder@0.1.13
  - @autometa/config@0.1.9

## 0.1.12

### Patch Changes

- Updated dependencies [2cbc095e]
  - @autometa/test-builder@0.1.12
  - @autometa/jest-executor@0.1.12

## 0.1.11

### Patch Changes

- 53f958e1: Fix: steps not executing onStepEnded event when an error was thrown
- Updated dependencies [53f958e1]
  - @autometa/jest-executor@0.1.11
  - @autometa/scopes@0.2.11
  - @autometa/app@0.1.8
  - @autometa/asserters@0.1.3
  - @autometa/config@0.1.8
  - @autometa/errors@0.1.3
  - @autometa/events@0.1.6
  - @autometa/gherkin@0.4.5
  - @autometa/test-builder@0.1.11
  - @autometa/types@0.4.1

## 0.1.10

### Patch Changes

- Fix: bad dist published
- Updated dependencies
  - @autometa/jest-executor@0.1.10
  - @autometa/test-builder@0.1.10
  - @autometa/config@0.1.7
  - @autometa/scopes@0.2.10
  - @autometa/app@0.1.7

## 0.1.9

### Patch Changes

- f167963f: Fix: typo in AutometaWorld 'dfromPhrase' -> 'fromPhrase'
- Updated dependencies [f167963f]
  - @autometa/app@0.1.6
  - @autometa/scopes@0.2.9
  - @autometa/test-builder@0.1.9
  - @autometa/config@0.1.6
  - @autometa/jest-executor@0.1.9

## 0.1.8

### Patch Changes

- Updated dependencies [12bd4b1e]
  - @autometa/errors@0.1.2
  - @autometa/scopes@0.2.8
  - @autometa/app@0.1.5
  - @autometa/asserters@0.1.2
  - @autometa/config@0.1.5
  - @autometa/events@0.1.5
  - @autometa/gherkin@0.4.4
  - @autometa/jest-executor@0.1.8
  - @autometa/test-builder@0.1.8

## 0.1.7

### Patch Changes

- Updated dependencies [ff45dc43]
  - @autometa/jest-executor@0.1.7
  - @autometa/events@0.1.4
  - @autometa/scopes@0.2.7
  - @autometa/test-builder@0.1.7

## 0.1.6

### Patch Changes

- 29ed7239: fix(test-builder): onStepStart event not firing
- Updated dependencies [29ed7239]
  - @autometa/jest-executor@0.1.6
  - @autometa/test-builder@0.1.6
  - @autometa/gherkin@0.4.3
  - @autometa/events@0.1.3
  - @autometa/scopes@0.2.6

## 0.1.5

### Patch Changes

- 4a16497d: fix(scopes): hooks not executing without tag expressions
- Updated dependencies [4a16497d]
  - @autometa/scopes@0.2.5
  - @autometa/app@0.1.4
  - @autometa/jest-executor@0.1.5
  - @autometa/test-builder@0.1.5
  - @autometa/config@0.1.4

## 0.1.4

### Patch Changes

- e243e8b4: fix: globally scoped hooks not executing
- Updated dependencies [e243e8b4]
  - @autometa/jest-executor@0.1.4
  - @autometa/test-builder@0.1.4
  - @autometa/scopes@0.2.4
  - @autometa/gherkin@0.4.2
  - @autometa/events@0.1.2

## 0.1.3

### Patch Changes

- @autometa/app@0.1.3
- @autometa/scopes@0.2.3
- @autometa/test-builder@0.1.3
- @autometa/config@0.1.3
- @autometa/jest-executor@0.1.3

## 0.1.2

### Patch Changes

- Updated dependencies [e8f02f3a]
  - @autometa/gherkin@0.4.1
  - @autometa/errors@0.1.1
  - @autometa/scopes@0.2.2
  - @autometa/app@0.1.2
  - @autometa/events@0.1.1
  - @autometa/jest-executor@0.1.2
  - @autometa/test-builder@0.1.2
  - @autometa/asserters@0.1.1
  - @autometa/config@0.1.2

## 0.1.1

### Patch Changes

- @autometa/app@0.1.1
- @autometa/scopes@0.2.1
- @autometa/test-builder@0.1.1
- @autometa/config@0.1.1
- @autometa/jest-executor@0.1.1

## 0.1.0

### Minor Changes

- 554b77e: Releasing packages

### Patch Changes

- Updated dependencies [554b77e]
  - @autometa/app@0.1.0
  - @autometa/asserters@0.1.0
  - @autometa/config@0.1.0
  - @autometa/errors@0.1.0
  - @autometa/events@0.1.0
  - @autometa/gherkin@0.4.0
  - @autometa/jest-executor@0.1.0
  - @autometa/scopes@0.2.0
  - @autometa/test-builder@0.1.0
  - @autometa/types@0.4.0
