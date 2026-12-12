# @autometa/events

## 1.0.0-rc.5

### Major Changes

- 606deadc7: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.

### Minor Changes

- 6c0c368a1: Add the `attachment` event and `attach(data, mediaType, options)` (exported from `@autometa/executor`): a step or hook can attach text or binary data, and listeners receive it through `onAttachment` with the step or hook it belongs to. `hook.completed` now carries `status`, `durationMs` and `error` in its metadata, and `step.started` / `step.completed` carry the matched step definition's `definitionId`. All additions; existing events and payload keys are unchanged.
- 018f686e4: `registerTestListener` now calls every handler (including `onEvent`) with the listener as `this`. Class-based listeners with private fields and instance state work without `@Bind` or manual binding.
- 448016fa7: Listeners are isolated. A listener that throws, or rejects, no longer fails the hook or test that emitted the event, and the listeners after it still run. The first failure of each listener is reported once as a `process` warning with the code `AUTOMETA_LISTENER_FAILED` (it names the listener, the event type and the error message), and every failure is published as an `error` event with `phase: "runner"` and `metadata.source: "listener"`. A failing `onError` listener is only warned about, so it cannot loop. `registerTestListener(listener, { strict: true })` opts a listener back in to failing the run: its errors propagate as before. `registerTestListener` also takes a `name` for the warning (it defaults to the listener's constructor name). Raw `dispatcher.subscribe` subscribers are isolated the same way and take the same `strict` and `name` options as a third argument. Add `reason` (`"tag-filter" | "skip-tag" | "skip-mode"`) to `ScenarioEventMetadata`, set on scenarios the executor skips without running them.

### Patch Changes

- 8c26bb0f5: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/core` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- c5b0b06fe: A feature or process hook that throws no longer leaves the standalone run green. Before this, `autometa run --standalone` printed the error but reported every scenario as passed and exited 0, whichever hook it was.

  - A failed `BeforeFeature`, `BeforeRun` or `BeforeAll` hook fails every scenario that needs it with the hook's error, and none of their own hooks or steps run (`BeforeFeature` affects only its own feature). The scenarios' `After` hooks still run, as they do after a failed `Before` hook. The run exits 1, and the Messages stream shows each scenario as a failed test case carrying the error. The executor (`@autometa/executor`) now keeps a failed feature, rule or outline Before hook on the scope, so every scenario beneath it fails with that error and the hook does not run again; under Vitest and Jest the host already did not run those scenarios, so nothing changes there.
  - A failed `AfterFeature`, `AfterAll` or `AfterRun` hook leaves the scenarios' results as they were but fails the run: exit code 1, a line under the summary naming the hook (kind, name if it has one, `file:line`) and its error, and `success: false` with a `message` on `testRunFinished`. `@autometa/suite-tree` reports a failed `AfterAll` or `AfterRun` as an `error` event of the `hook` phase, which is how the standalone runtime knows which hook it was; `@autometa/events` gains the `beforeRun`, `afterRun`, `beforeAll` and `afterAll` hook kinds for it.

  Nothing breaks for a project whose hooks pass. A project whose feature or process hook was throwing, and was reported green, now fails: that is the fix, and what `BeforeRun` and `BeforeAll` were documented to do. The public API only grows (four `HookKind` values, an optional `hookFailures` list on the standalone run result).

- Updated dependencies [8c26bb0f5]
- Updated dependencies [5b1e84a01]
- Updated dependencies [3bcffc028]
- Updated dependencies [018f686e4]
- Updated dependencies [4705c95d1]
- Updated dependencies [2c356adfd]
- Updated dependencies [5462ca51f]
- Updated dependencies [39a36a488]
- Updated dependencies [b124a885e]
- Updated dependencies [88baf72cf]
- Updated dependencies [606deadc7]
  - @autometa/gherkin@1.0.0-rc.3
  - @autometa/injection@1.0.0-rc.3

## 1.0.0-rc.4

### Minor Changes

- 9bdf2b6b: ### @autometa/events

  - Add `StepEventMetadata` and `ScenarioEventMetadata` types (`index`, `status`, `durationMs`, `args`, `error`) and use them for `metadata` on step, scenario, example and status events; arbitrary extra keys are still accepted
  - Split `StepEvent`, `ScenarioLifecycleEvent` and `ExampleLifecycleEvent` into `*StartedEvent` / `*CompletedEvent` members of a union, and type the `registerTestListener` handlers (`onStepStarted`, `onStepCompleted`, `onScenarioCompleted`, ...) accordingly

  ### @autometa/executor

  - `step.started` now carries the resolved step `args`; `step.completed` carries `status`, `durationMs`, `args` and, for failures, `error`
  - Steps skipped after a failure or a pending step now emit `step.started` / `step.completed` with `status: "skipped"`
  - `scenario.completed`, `example.completed` and `status.changed` metadata now include `status`, `durationMs` and `error` alongside the existing `result`
  - Add opt-in `logging.groupSteps` support: step output is wrapped in `console.group(<keyword> <text>)`

## 1.0.0-rc.3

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

## 1.0.0-rc.2

### Patch Changes

- Updated dependencies [194871e0]
- Updated dependencies [1bd3dbe5]
  - @autometa/injection@1.0.0-rc.2
  - @autometa/gherkin@1.0.0-rc.2

## 1.0.0-rc.1

### Patch Changes

- Roll prerelease tag to rc.1+ for the v1 rewrite packages (rc2 drop).
- Updated dependencies
  - @autometa/gherkin@1.0.0-rc.1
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
  - @autometa/gherkin@1.0.0-rc.0
  - @autometa/injection@1.0.0-rc.0

## 0.3.2

### Patch Changes

- @autometa/gherkin@0.7.2

## 0.3.1

### Patch Changes

- @autometa/gherkin@0.7.1

## 0.3.0

### Minor Changes

- 7440e9f: feat: new group based hooks for feature, rule, outline and examples

### Patch Changes

- Updated dependencies [7440e9f]
  - @autometa/gherkin@0.7.0

## 0.2.27

### Patch Changes

- Updated dependencies [205ee3b]
  - @autometa/gherkin@0.6.15

## 0.2.26

### Patch Changes

- Updated dependencies [6e2203c]
  - @autometa/gherkin@0.6.14

## 0.2.25

### Patch Changes

- Updated dependencies [bf6e5dd]
  - @autometa/gherkin@0.6.13

## 0.2.24

### Patch Changes

- Updated dependencies [c9cc41c]
  - @autometa/gherkin@0.6.12

## 0.2.23

### Patch Changes

- Updated dependencies [be770fc]
  - @autometa/gherkin@0.6.11

## 0.2.22

### Patch Changes

- Updated dependencies [51ad241]
  - @autometa/gherkin@0.6.10

## 0.2.21

### Patch Changes

- @autometa/gherkin@0.6.9

## 0.2.20

### Patch Changes

- @autometa/gherkin@0.6.8

## 0.2.19

### Patch Changes

- @autometa/gherkin@0.6.7

## 0.2.18

### Patch Changes

- @autometa/gherkin@0.6.6

## 0.2.17

### Patch Changes

- @autometa/gherkin@0.6.5

## 0.2.16

### Patch Changes

- @autometa/gherkin@0.6.4

## 0.2.15

### Patch Changes

- Updated dependencies
  - @autometa/gherkin@0.6.3

## 0.2.14

### Patch Changes

- @autometa/gherkin@0.6.2

## 0.2.13

### Patch Changes

- @autometa/gherkin@0.6.1

## 0.2.12

### Patch Changes

- Updated dependencies [7e9d2bc]
  - @autometa/gherkin@0.6.0

## 0.2.11

### Patch Changes

- Updated dependencies [d563916]
  - @autometa/gherkin@0.5.8

## 0.2.10

### Patch Changes

- Updated dependencies [3fe2ad4]
  - @autometa/errors@0.2.2
  - @autometa/gherkin@0.5.7

## 0.2.9

### Patch Changes

- Updated dependencies [3493bb6]
  - @autometa/errors@0.2.1
  - @autometa/gherkin@0.5.6

## 0.2.8

### Patch Changes

- @autometa/gherkin@0.5.5

## 0.2.7

### Patch Changes

- Updated dependencies [6fe8f64]
  - @autometa/gherkin@0.5.4

## 0.2.6

### Patch Changes

- Updated dependencies [b5ce008]
  - @autometa/errors@0.2.0
  - @autometa/gherkin@0.5.3

## 0.2.5

### Patch Changes

- 04ed85d: feat: added HTP client based on axios
- Updated dependencies [04ed85d]
  - @autometa/gherkin@0.5.2
  - @autometa/errors@0.1.4

## 0.2.4

### Patch Changes

- Updated dependencies [4b796f8]
  - @autometa/gherkin@0.5.1

## 0.2.3

### Patch Changes

- Updated dependencies [329c6b8]
  - @autometa/gherkin@0.5.0

## 0.2.2

### Patch Changes

- fix: exporting event types

## 0.2.1

### Patch Changes

- 3672161c: Fix: export event option types

## 0.2.0

### Minor Changes

- 51d88780: Feat: Add Async Test Event support to new runner

## 0.1.6

### Patch Changes

- 53f958e1: Fix: steps not executing onStepEnded event when an error was thrown
- Updated dependencies [53f958e1]
  - @autometa/errors@0.1.3
  - @autometa/gherkin@0.4.5
  - @autometa/types@0.4.1

## 0.1.5

### Patch Changes

- Updated dependencies [12bd4b1e]
  - @autometa/errors@0.1.2
  - @autometa/gherkin@0.4.4

## 0.1.4

### Patch Changes

- ff45dc43: fix(jest-executor): step text was not correctly logged

## 0.1.3

### Patch Changes

- 29ed7239: fix(test-builder): onStepStart event not firing
- Updated dependencies [29ed7239]
  - @autometa/gherkin@0.4.3

## 0.1.2

### Patch Changes

- @autometa/gherkin@0.4.2

## 0.1.1

### Patch Changes

- Updated dependencies [e8f02f3a]
  - @autometa/gherkin@0.4.1
  - @autometa/errors@0.1.1

## 0.1.0

### Minor Changes

- 554b77e: Releasing packages

### Patch Changes

- Updated dependencies [554b77e]
  - @autometa/errors@0.1.0
  - @autometa/gherkin@0.4.0
  - @autometa/types@0.4.0

## 0.0.10

### Patch Changes

- @autometa/gherkin@0.3.3

## 0.0.9

### Patch Changes

- @autometa/gherkin@0.3.2

## 0.0.8

### Patch Changes

- 6a4a9ac: Swapped project type to "composite", unified build system for most projects
- Updated dependencies [6a4a9ac]
  - @autometa/gherkin@0.3.1
  - @autometa/types@0.3.1

## 0.0.7

### Patch Changes

- Updated dependencies [b48f577]
  - @autometa/gherkin@0.3.0
  - @autometa/types@0.3.0
  - @autometa/dto-builder@0.9.1

## 0.0.6

### Patch Changes

- Updated dependencies [a874510]
  - @autometa/dto-builder@0.9.0
  - @autometa/gherkin@0.2.5

## 0.0.5

### Patch Changes

- bc5e12c: Added 'overloaded' package for overloaded or pattern matched functins and methods
- Updated dependencies [bc5e12c]
  - @autometa/gherkin@0.2.4

## 0.0.4

### Patch Changes

- Updated dependencies [64bacd4]
  - @autometa/gherkin@0.2.3

## 0.0.3

### Patch Changes

- Updated dependencies [064b589]
  - @autometa/dto-builder@0.8.0
  - @autometa/gherkin@0.2.2

## 0.0.2

### Patch Changes

- Updated dependencies [cfc35f4]
  - @autometa/dto-builder@0.7.1
  - @autometa/gherkin@0.2.1
  - @autometa/types@0.2.1
