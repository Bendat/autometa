# @autometa/assertions

## 1.1.0

### Minor Changes

- 4c055bf79: Assertion ergonomics:

  - A facet's `ensure` is typed with the domain matchers its context names:
    `FacetContext<Need, { toBeOnTheMenu: typeof toBeOnTheMenu }>`.
  - A facet's context hands it the world's built-ins (`log`, `attach`, `skip`, `unique`, `run`,
    `cleanup`, `scenario`, `feature`, `is`), so its need says only what the suite adds.
  - `scenario.startedAt` says when the scenario began.
  - A facet that uses `attach`, `skip`, `scenario`, `feature` or `unique` where the world has none
    fails with `AM2510`, naming the member and the scope.
  - A node matcher's failure names its subject in its first line, `ensure(cups).toBeEven()`, when the
    chain or the matcher names one.
  - A passing assertion record compares what the matcher read: `toHaveLength` keeps the length and
    `toHaveProperty` the property, not the whole received value.
  - A node's domain matchers are typed on the chains `each`, `toSatisfyAll` and `toSatisfyAny` give
    their callbacks, and after `as`, `map`, `pluck` and `prop`.

  `ScenarioInfo` gains `startedAt`, and `FacetContext` gains `is`, `log`, `attach`, `skip`, `unique`,
  `run`, `cleanup`, `scenario` and `feature`. Code that builds either object itself, such as a test
  double, has to add them.

- 457697bf1: An asynchronous custom matcher can be awaited. `await ensure(order).toBeStored()` waits for the verdict and fails
  at that line; before, it returned at once and the failure was reported when the step ended. One that is not awaited
  is still waited for by the step, as before, and an awaited failure is reported once.

  Nothing that compiled stops compiling: the chain is still chained on as before. Every link after an asynchronous
  matcher can also be awaited, and `await ensure(order).toBeStored().toBe(order)` waits for `toBeStored`. A chain of
  synchronous matchers is unchanged, and is not thenable.

  A matcher's definition also exposes `check` in its type, so one matcher can compose another.

### Patch Changes

- Updated dependencies [a927bf181]
- Updated dependencies [51892816c]
  - @autometa/executor@1.0.2

## 1.0.1

### Patch Changes

- aeae55d5c: Assertion records cost much less: a call site is resolved once for each place in the code, and is
  read only for a row that is written. Records are unchanged.
  - @autometa/executor@1.0.1

## 1.0.0

### Major Changes

- c07379348: `toStrictEqual` now compares what objects are made from, as Jest's does and as its failure message already said: a class instance no longer equals a plain object with the same fields, or an instance of another class, at any depth (nested properties, array items, `Map` and `Set` members). This holds under `.not`, `ensure.soft`, `ensure.all`, `resolves` and `ensure.eventually`. A check that relied on the loose comparison now fails: use `toEqual` to compare fields only, or build the expected value from the same class. `undefined` properties and holes in arrays were already told apart, and still are.
- 805ddf77d: A plain `ensure(...)` whose failure is collected (inside `ensure.all`, or on a node with `assertions: { mode: "soft" }`) is still a hard chain: its first failed check ends that chain. What is chained after the failed check does not run, and reading `.value` from it throws the failure, so a narrowed `.value` is never read after a check that failed. The step or block goes on at the next statement. Before, the rest of the chain ran and `.value` returned the subject. To report every check of one chain, use `ensure.soft(subject)` or one statement per check.
- 606deadc7: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.
- ae3b5d3ee: State that copies of the package share is kept through `sharedState` from `@autometa/errors`, under the names `@autometa/<package>/<name>`. Nothing changes for a suite whose Autometa packages come from one release.

  The suite tree's registry, epoch and internal maps, the executor's host-end handlers, step scope, attachment context, attach function and thrown relay, the `ensure.all` scope of assertions, the event bus, env's redactor and http's error view and ledger were kept on `globalThis` under keys in three styles (`Symbol.for("@autometa/...")`, a `"__AUTOMETA_..."` string, and a `Symbol.for` with a path of its own). They are now entries of one table, each with the version of its shape, so a process that holds two releases that disagree about one of them fails with AM1021 at the call that found out, instead of reading nothing. Packages that read a state without importing its owner (assertions reads the step scope, http reads the attach function and the introspection flag) call `sharedState(...).read()`.

  `@autometa/events` and `@autometa/assertions` gain `@autometa/errors` as a dependency. **Breaking:** the old keys are not read, and a release from before this change does not use the table, so a process that mixes releases from before and after it does not share these states and AM1021 cannot report it: HTTP attachments go missing under an older executor, and assertions under an older executor do not collect soft failures. Upgrade the Autometa packages together.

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

- 84298e057: `assertionChecks`: the built-in matchers that compare values, as pure functions that return the verdict
  a `defineMatcher` check returns (`pass`, `message(negated)`, `actual`, `expected`). A domain matcher can
  `return assertionChecks.toMatchTable(actual, rows)` and fail with the built-in's message and diff. The
  built-in matchers run on the same functions, with unchanged output.
- d0dda18f2: A failed assertion's message says each thing once. The matcher call and its verdict are on two lines, then one blank line, then `Expected:` and `Received:` on consecutive lines. A diff is added for an object or an array, and for a value that prints on several lines, but not for two single-line scalars, so `ensure(201).toBe(200)` no longer repeats the values in a diff. The `Matcher:` line is added only when the first line does not already name the matcher, so it no longer repeats `toBe` or the `ensure.eventually` name. `EnsureError`'s `matcher`, `expected` and `actual` are unchanged. The layout changed, so a test that matches a whole failure message must be updated; a test that matches its parts is not affected.
- 201ccf8f0: Every `ensure` assertion is now recorded on the step or hook it ran in, and the report lists a step's assertions in order:
  a quiet count on a step that passed, open rows on one that did not. A passing record holds the matcher, label, place and
  expected text, never the value checked beyond the `compared` summary; a failing one holds the redacted diff. The built-in
  HTTP body, attribute and header steps record their assertions without values.

  The built-in HTTP status steps record their check ("status is 201").

  The stack of a failed matcher now starts at the line that called it, without the matcher's own frames;
  `AUTOMETA_STACK=full` keeps them.

- 0d5190b80: `ensure(value).as("the repair job")` names a check's subject (the `label` option, on the chain), and
  `defineMatcher({ subject: "the repair job", check })` gives a domain matcher a default name, so a record
  no longer says "value has outcome 'applied'". `extendEnsure` takes `subjects` for the same.
- 98dde2613: Add `await ensure(promise).resolves.<matcher>(...)`, the async twin of `rejects`: it awaits a promise (or a function returning one) and checks the value with any chain matcher, with `.not` on either side, matcher values and the table matchers. A promise that rejects fails the check, with or without `.not`. Add `ensure.eventually(producer, { timeout, interval, attempts })`, which calls the producer again until the matcher passes. A producer that throws counts as a failed attempt, and the final failure (`EventuallyError`) shows the last value or error, the attempt count and the elapsed time. `ensure.soft.eventually(...)` and `ensure.all(...)` collect that failure, and like a soft chain it has no `.value`. Add `pollUntil` and `toMilliseconds`, the retry core and duration parser that `ensure.eventually` and `HTTP.poll` share; durations are milliseconds, strings such as `'500ms'` and `'30s'`, or `{ duration, unit }`. Inside a running step, an async matcher (`resolves`, `rejects`, `eventually`) that is never awaited now fails the step when it ends with an `AM5001` error (`UnawaitedAssertionError`) that names the matcher and its call site. Outside a step there is no detection.
- d30c3f7f4: Add collection, string and date matchers whose failures name the element or value at fault and say why. Collections: `toSatisfyAll(check)` and `toSatisfyAny(check)` (a function that gets each element's chain, or an `is.*` matcher value; the failure names each element by index with the inner assertion's own message), `toContainExactly(items)` (any order, missing and unexpected items listed), `toContainInOrder(items)`, `toBeSorted({ by, order })` (the first pair out of order is shown), `toHaveUniqueItems({ by })`, `toBeEmpty()`, and a range form of `toHaveLength({ min, max })`. Strings: `toStartWith`, `toEndWith`, `toEqualIgnoringCase`, `toEqualIgnoringWhitespace`, `toMatchLines([...])`, the format checks `toBeJSON`, `toBeUUID`, `toBeEmail` and `toBeURL`, and `toContain(text, { ignoreCase: true })`. Dates: `toBeWithin(expected, { ms | seconds | minutes })`, `toBeBefore`, `toBeAfter`, `toBeBetween` and `toBeSameDay(expected, timeZone?)`, which take a `Date`, an ISO 8601 string or epoch milliseconds and state the gap ("2m 13s later than allowed"). All of them work with `.not`, `ensure.soft`, `ensure.all`, `resolves` and `ensure.eventually`, and narrow `.value` like the existing matchers. The option and argument types (`LengthRange`, `DateLike`, `DateTolerance`, `LineExpectation`, `ContainOptions`, `SatisfyCheck`, `SatisfyAnyCheck`, `SortedOptionsOf`, `UniqueOptionsOf`, `ElementKey`, `ElementOf`) are exported.
- 18421bcad: Add `is.*` matcher values with Jest's names and meanings (`is.any`, `is.anything`, `is.objectContaining`, `is.arrayContaining`, `is.stringContaining`, `is.stringMatching`, `is.closeTo` and the `is.not.*` inverses). They work inside `toEqual`, `toStrictEqual`, `toMatchObject`, `toContainEqual` and `toHaveProperty(path, value)` at any depth, are typed, and print readably in failure diffs. Add `ensure.soft(subject)`, which collects failures instead of throwing, and `ensure.all(callback)`, a sync or async block that collects every failed assertion and throws one `EnsureAggregateError` with a structured `failures` list. `DeepExpected<T>` and `DeepPartialExpected<T>` opt in to type-checking an expected shape against the subject. `EnsureError` now carries its `label`. Hard `ensure(x)` stays the default and nothing existing changes.
- 5b1e84a01: Add the table matchers `toMatchTable`, `toMatchTableInAnyOrder` and `toContainTableRows`. They compare an array of objects with the step's `DataTable` (cells compared as text, never coerced) or with rows built in code (compared by value, so a cell may be an `is.*` matcher value at any depth). Only the table's columns are compared; a header matches a field by name, camel-cased name or dotted path, and a header that matches no field is an error with a did-you-mean. A failure prints the rows as a table with `-` and `+` prefixes, the wrong cells by path, and the closest row when a single cell differs. The matchers work with `.not`, `ensure.soft` and `ensure.all`. The `"matrix"` overloads of the `ensure.runtime` table helpers are marked `@deprecated`.
- 15e4d84f5: refactor(errors): `MatcherDefinitionError` (AM5002) and `UnawaitedAssertionError` (AM5001) extend `DiagnosticError` (D-115)

  The messages are unchanged. Each has `detail`, the text after the code, and `docs`, its section in the error-code reference. `UnawaitedAssertionError` keeps its `cause` out of enumerable properties, as every `AutomationError` does.

- a96d0fa71: Add fluent `ensure(...)` helpers for arrays/objects (`tap`, `map`, `each`, `pluck`, `prop`) and a `toBeTypeOf(...)` matcher. Improve `toBeInstanceOf(Array)` typing so chained array operations preserve element types.
- 34bca15d1: Add `toMatchObject`, `toHaveProperty(path, value?)`, string `toMatch(regex | substring)`, `toContain`, `toThrow(matcher?)` and an async `rejects.toThrow(matcher?)` to `ensure(...)`, all supporting `.not`, labels and plugin-level negation. Equality matchers (`toBe`) now accept the widened primitive of the received type (`"a" | "b"` accepts any `string`, a numeric literal union accepts any `number`) while still type-checking object types, and `toBeTruthy()` now narrows away falsy members of the value type.
- f5f29a25b: feat(assertions): `extendEnsure(extension)` adds matchers to `ensure`, and `insideAll()` says whether an `ensure.all` block is running. The extension's matchers are methods of every chain the returned `ensure` makes: `.not`, `ensure.soft`, `ensure.all`, `each`, `map`, `pluck`, `prop`, `resolves` and `ensure.eventually` (with its soft form) carry them as built-ins do, and a matcher with a built-in's name replaces it in all of them. A matcher is `(subject, { isNot, label }, ...args) => void | Promise`, fails by throwing an `EnsureError` and honours `isNot` itself. Types are not extended (the host adds them).

  A matcher may be asynchronous. Its verdict belongs to the `ensure.all` block the chain was made in, and the block waits for it before it reports, so a failure that arrives late is listed with the rest. Under `resolves` and `eventually` the call waits for it. Outside a block it goes to the extension's `track` function, or, with none, the call throws a `TypeError` that names the fix. Additive: nothing changes for code that does not call `extendEnsure`.

  One behaviour to know: an `ensure.all` block with a synchronous callback returns a promise (instead of its value) only when an asynchronous custom matcher started in it. That promise is tracked like `resolves` is, so a step that does not await it fails with `AM5001`.

  A verdict that crashes (rejects with an error that is not an assertion failure) is rethrown by the block it belongs to, whenever it settled; a chain a view (`resolves`, `ensure.eventually`) returned is an ordinary chain, so an asynchronous matcher called on it is tracked like any other.

  An asynchronous custom matcher in the callback of `toSatisfyAll` or `toSatisfyAny`, which need each element's verdict before the next, throws a `TypeError` (the callback may not return a promise either), instead of every element reading as a pass.

  A soft chain (`ensure.soft`) that is not inside a block records an asynchronous verdict's failure into the step's collection, in the place the call had, and the host waits for it, so synchronous and asynchronous soft failures are listed together in call order. The same order holds in blocks.

  `extendEnsure` refuses a matcher named like a member of the chain the engine uses itself (`not`, `value`, `tap`, `resolves`, `then`, and internals such as `fail` and `state`) with a `MatcherDefinitionError` (`AM5002`), where such a matcher used to overwrite the engine's own method. `reservedMatcherNames()` and `isReservedMatcherName(name)` return the list, read from the chain. Replacing a built-in matcher stays allowed. The `resolves` and `eventually` views now offer only public matchers (`to...`) and the extension's. `ensure.soft.readable(subject)` is a soft chain whose `.value` is readable, carried through `.not`, matchers, `resolves` and `rejects`.

- d118451fe: A facet's `ensure(subject)` chain is typed as what it is: negated or not, by whether the facet is read as `ensure.<facet>` or `ensure.not.<facet>`. It is a `FacetChain<T>` (exported from `@autometa/autometa`; the engine's type is `EnsureEitherChain<T>` in `@autometa/assertions`): no matcher narrows it, `.value` is the subject as it was given, and `.not` is another chain of the same kind. Before, it was typed as the positive chain, so `ensure(x).toBeDefined().value` in a facet, and a chain a facet method returned, were typed as narrowed under `ensure.not.<facet>` as well, where the check had passed because it did not hold. **Breaking (types only):** a facet that read a narrowed value from `ensure(x)` no longer compiles; use `ensure.always(x)`, which is never negated and narrows. Nothing changes at run time.
- 05e97b012: Add the `@autometa/http/steps` shared engine and Tier 2 mapped business steps (`defineHttpSteps`, `httpOutcomeSteps`, `statusCodeParam`, `HttpStepsError`), D-37 fuzzy and property-aware `is.*` matchers (`ignored`, `present`, `absent`, `optional`, `nullable`, `arrayOf`, `schema`, `toBeUUID`, `toBeEmail`, `toBeURL`, `toBeJSON` and `is.not.*`), internal seam `@autometa/suite-tree/internal`, soft failure and fixture resolution helpers on the internal step context, and Standard Schema v1 / OpenAPI spec helpers (`HTTP.getSpec()`, `HTTP.template()`) on `@autometa/http`.

  **Breaking change in `@autometa/suite-tree` (`AM2529`).** Every `response(phrase)` slot in one node chain (across nodes and attached step packs) must now have a unique phrase, even when `@autometa/http/steps` or `httpOutcomeSteps` is not attached. Existing suites that reuse the same `response("Order")` phrase on two differently named slots (`created: response("Order")`, `lookedUp: response("Order")`) now throw `AM2529` at declaration time: give each distinct slot its own phrase (`"Create Order"` vs `"Look Up Order"`). Redeclaring the same slot name with the same phrase on a descendant node, or re-attaching the same pack instance on a descendant, remains valid.

- eba2474dc: An async assertion a hook does not await now fails that hook with `AM5001`, as it does a step. Before, the scenario
  passed, and a standalone run then died after its summary with an uncaught `EnsureError`. This covers every kind of
  hook, `BeforeRun`, `BeforeAll`, `AfterAll` and `AfterRun` included, and a suite tree's `cleanup.add` functions. A
  poll the hook left running stops with it.
  `ensure.soft` in a hook still fails at once.

  Hooks now run in a scope of their own, so `tryGetStepScope()` returns one inside a hook, not only inside a step. The
  scope's new `kind` is `"step"` or `"hook"`, and `ended` says whether it is over.

  The shared state `@autometa/executor/step-scope` is now at version 2. Its owner (`@autometa/executor`) and its reader
  (`@autometa/assertions`) move together: a process that holds copies from before and after this change fails with AM1021,
  instead of an older copy of the assertions taking a hook's scope for a step's and collecting `ensure.soft` failures there.

  In a suite-tree project the report is masked like any other failure: a registered secret in it is hidden, whether the
  forgotten check was in a step, a hook, a cleanup or a fixture's teardown.

### Patch Changes

- 9f818f0b9: A failed assertion's record says `failure.lossy` when a limit on members, depth or size left part of `expected` or
  `actual` out. The report then keeps the error's own comparison, and never draws a diff of two sides that read the same.
- f84db2961: An `./internal` subpath, for `@autometa/http`: how a table matcher reads a column heading. Not public API.
- 6a931e738: fix(assertions): keep `.not` on the chain returned by `ensure.eventually` after a passing check. Previously `(await ensure.eventually(() => 1).not.toBe(2)).toBe(1)` passed because the returned chain dropped the negation. The same fix applies to the collected-failure path of `ensure.soft.eventually`.
- 8c26bb0f5: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/autometa` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- 7b863ac9b: Fixes the ES module build of `@autometa/autometa` failing to load under Playwright's loader with "Named export 'getPath' not found. The requested module '@jest/expect-utils' is a CommonJS module". These packages imported names from CommonJS dependencies (`@jest/expect-utils`, `jest-diff`, `jest-matcher-utils`, `closest-match`, `@babel/code-frame`, `esbuild`, `cli-highlight`, `yaml`), which Node resolves only for the names it can detect statically. They now read the names off the module namespace, which works under every loader and in the CommonJS build. `import { defineSuite } from "@autometa/autometa"` now works on every runner, Playwright included. `pnpm run verify:entrypoints` fails when a built ES module file imports a named export from a CommonJS-only dependency.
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

- 53f5350f6: `ensure.eventually(...)` that runs out of time or attempts shows what the failed matcher showed of the last value, not the value itself. For the built-in matchers that is the same value; for a custom matcher whose verdict chose less (`actual`), such as the HTTP matchers, which show a response's status and never the response with its request's headers, the `Last value:` line and the error's `actual` are that. `lastValue` still holds the raw value for code, and is no longer enumerable, so a reporter that prints the error does not print it.
- 4fe044d3b: Fix `toBeEmpty()` on plain objects so that own enumerable symbol keys count as properties. `ensure({ [Symbol("data")]: 1 }).toBeEmpty()` used to pass, because only string keys were counted. The failure message counts symbol keys too, and the assertions reference documents them.
- d56664af4: Fix `toBeSorted` so that incomparable keys always fail. The check stopped at the first out-of-order pair, so `ensure([2, 1, "a"]).not.toBeSorted()` passed without reporting that a number cannot be compared with a string. Every pair is now checked for comparability before the order is decided, with or without `.not`.
- 79111df2d: The records of the HTTP steps say what they checked. A status, header or body record has the matcher `status`,
  `header` or `body` and names its response ("status of the order"), and a header or body record now holds the
  expected and received values, with the client's mask rules and declared secrets applied. A record is marked
  `masked` when a mask rule or a declared secret hid something in it, and `withheld` only when it holds no value,
  as for the assertions of a mapping's `check` escape.
- c341ae79b: Roll prerelease tag to rc.1+ for the v1 rewrite packages (rc2 drop).
- 202ccae63: Test helpers are no longer published.
- 0c6549453: A passing table check's record now also holds the compared table: `compared.cells`, the subject's rows cut to the
  expected table's columns, as text, redacted and capped at 2 KB (`truncated`). `columns` and `rows` are unchanged.
- 71334e0a8: The public API now explains itself in the editor: every export and public member of these packages has a summary, functions and the methods you call have an example that is type-checked against the source, and options say what they default to. Comments that described the behaviour wrongly are corrected. Comments only: nothing behaves differently.
- Updated dependencies [c49c8c8c0]
- Updated dependencies [30858f253]
- Updated dependencies [8c26bb0f5]
- Updated dependencies [357705477]
- Updated dependencies [3e86a3ca6]
- Updated dependencies [7fbd41886]
- Updated dependencies [89999cbd2]
- Updated dependencies [5d7ccb7d4]
- Updated dependencies [15e4d84f5]
- Updated dependencies [0c8261b34]
- Updated dependencies [897d8a142]
- Updated dependencies [8ededb1ed]
- Updated dependencies [1dde2163b]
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
- Updated dependencies [51411ed5f]
- Updated dependencies [602da8b46]
- Updated dependencies [f46b07b90]
- Updated dependencies [212793aa2]
- Updated dependencies [194871e06]
- Updated dependencies [62390c4bd]
- Updated dependencies [5df1a4541]
- Updated dependencies [606deadc7]
- Updated dependencies [521a6576d]
- Updated dependencies [83dceff75]
- Updated dependencies [8e66873a4]
- Updated dependencies [358fde4db]
- Updated dependencies [c341ae79b]
- Updated dependencies [e6b5f88c7]
- Updated dependencies [9b341eb21]
- Updated dependencies [459a7f7b8]
- Updated dependencies [7c36d9be7]
- Updated dependencies [49bd2d10d]
- Updated dependencies [8ee6e82c2]
- Updated dependencies [2421ce209]
- Updated dependencies [dc81f1cfa]
- Updated dependencies [7fceebdc9]
- Updated dependencies [ae3b5d3ee]
- Updated dependencies [f8bfa32bc]
- Updated dependencies [3dc28696f]
- Updated dependencies [c5b0b06fe]
- Updated dependencies [d85bc5a91]
- Updated dependencies [d771b31ed]
- Updated dependencies [1b12183df]
- Updated dependencies [f545199e5]
- Updated dependencies [444d3d531]
- Updated dependencies [f6a6af76b]
- Updated dependencies [202ccae63]
- Updated dependencies [5c402dae9]
- Updated dependencies [6dab5d9ba]
- Updated dependencies [1bd3dbe54]
- Updated dependencies [f6871287f]
- Updated dependencies [9bdf2b6b4]
- Updated dependencies [09aae0fa0]
- Updated dependencies [eba2474dc]
- Updated dependencies [7d190df36]
- Updated dependencies [041df415d]
- Updated dependencies [39896e93e]
- Updated dependencies [a70fb8723]
- Updated dependencies [5289b99c1]
- Updated dependencies [e7ac67526]
  - @autometa/executor@1.0.0
  - @autometa/errors@1.0.0
  - @autometa/gherkin@1.0.0

## 1.0.0-rc.9

### Minor Changes

- 201ccf8f0: Every `ensure` assertion is now recorded on the step or hook it ran in, and the report lists a step's assertions in order:
  a quiet count on a step that passed, open rows on one that did not. A passing record holds the matcher, label, place and
  expected text, never the value checked beyond the `compared` summary; a failing one holds the redacted diff. The built-in
  HTTP body, attribute and header steps record their assertions without values.

  The built-in HTTP status steps record their check ("status is 201").

  The stack of a failed matcher now starts at the line that called it, without the matcher's own frames;
  `AUTOMETA_STACK=full` keeps them.

## 1.0.0-rc.8

### Minor Changes

- 84298e057: `assertionChecks`: the built-in matchers that compare values, as pure functions that return the verdict
  a `defineMatcher` check returns (`pass`, `message(negated)`, `actual`, `expected`). A domain matcher can
  `return assertionChecks.toMatchTable(actual, rows)` and fail with the built-in's message and diff. The
  built-in matchers run on the same functions, with unchanged output.

## 1.0.0-rc.7

### Major Changes

- c07379348: `toStrictEqual` now compares what objects are made from, as Jest's does and as its failure message already said: a class instance no longer equals a plain object with the same fields, or an instance of another class, at any depth (nested properties, array items, `Map` and `Set` members). This holds under `.not`, `ensure.soft`, `ensure.all`, `resolves` and `ensure.eventually`. A check that relied on the loose comparison now fails: use `toEqual` to compare fields only, or build the expected value from the same class. `undefined` properties and holes in arrays were already told apart, and still are.
- 805ddf77d: A plain `ensure(...)` whose failure is collected (inside `ensure.all`, or on a node with `assertions: { mode: "soft" }`) is still a hard chain: its first failed check ends that chain. What is chained after the failed check does not run, and reading `.value` from it throws the failure, so a narrowed `.value` is never read after a check that failed. The step or block goes on at the next statement. Before, the rest of the chain ran and `.value` returned the subject. To report every check of one chain, use `ensure.soft(subject)` or one statement per check.
- 606deadc7: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.
- ae3b5d3ee: State that copies of the package share is kept through `sharedState` from `@autometa/errors`, under the names `@autometa/<package>/<name>`. Nothing changes for a suite whose Autometa packages come from one release.

  The suite tree's registry, epoch and internal maps, the executor's host-end handlers, step scope, attachment context, attach function and thrown relay, the `ensure.all` scope of assertions, the event bus, env's redactor and http's error view and ledger were kept on `globalThis` under keys in three styles (`Symbol.for("@autometa/...")`, a `"__AUTOMETA_..."` string, and a `Symbol.for` with a path of its own). They are now entries of one table, each with the version of its shape, so a process that holds two releases that disagree about one of them fails with AM1021 at the call that found out, instead of reading nothing. Packages that read a state without importing its owner (assertions reads the step scope, http reads the attach function and the introspection flag) call `sharedState(...).read()`.

  `@autometa/events` and `@autometa/assertions` gain `@autometa/errors` as a dependency. **Breaking:** the old keys are not read, and a release from before this change does not use the table, so a process that mixes releases from before and after it does not share these states and AM1021 cannot report it: HTTP attachments go missing under an older executor, and assertions under an older executor do not collect soft failures. Upgrade the Autometa packages together.

### Minor Changes

- d0dda18f2: A failed assertion's message says each thing once. The matcher call and its verdict are on two lines, then one blank line, then `Expected:` and `Received:` on consecutive lines. A diff is added for an object or an array, and for a value that prints on several lines, but not for two single-line scalars, so `ensure(201).toBe(200)` no longer repeats the values in a diff. The `Matcher:` line is added only when the first line does not already name the matcher, so it no longer repeats `toBe` or the `ensure.eventually` name. `EnsureError`'s `matcher`, `expected` and `actual` are unchanged. The layout changed, so a test that matches a whole failure message must be updated; a test that matches its parts is not affected.
- 98dde2613: Add `await ensure(promise).resolves.<matcher>(...)`, the async twin of `rejects`: it awaits a promise (or a function returning one) and checks the value with any chain matcher, with `.not` on either side, matcher values and the table matchers. A promise that rejects fails the check, with or without `.not`. Add `ensure.eventually(producer, { timeout, interval, attempts })`, which calls the producer again until the matcher passes. A producer that throws counts as a failed attempt, and the final failure (`EventuallyError`) shows the last value or error, the attempt count and the elapsed time. `ensure.soft.eventually(...)` and `ensure.all(...)` collect that failure, and like a soft chain it has no `.value`. Add `pollUntil` and `toMilliseconds`, the retry core and duration parser that `ensure.eventually` and `HTTP.poll` share; durations are milliseconds, strings such as `'500ms'` and `'30s'`, or `{ duration, unit }`. Inside a running step, an async matcher (`resolves`, `rejects`, `eventually`) that is never awaited now fails the step when it ends with an `AM5001` error (`UnawaitedAssertionError`) that names the matcher and its call site. Outside a step there is no detection.
- d30c3f7f4: Add collection, string and date matchers whose failures name the element or value at fault and say why. Collections: `toSatisfyAll(check)` and `toSatisfyAny(check)` (a function that gets each element's chain, or an `is.*` matcher value; the failure names each element by index with the inner assertion's own message), `toContainExactly(items)` (any order, missing and unexpected items listed), `toContainInOrder(items)`, `toBeSorted({ by, order })` (the first pair out of order is shown), `toHaveUniqueItems({ by })`, `toBeEmpty()`, and a range form of `toHaveLength({ min, max })`. Strings: `toStartWith`, `toEndWith`, `toEqualIgnoringCase`, `toEqualIgnoringWhitespace`, `toMatchLines([...])`, the format checks `toBeJSON`, `toBeUUID`, `toBeEmail` and `toBeURL`, and `toContain(text, { ignoreCase: true })`. Dates: `toBeWithin(expected, { ms | seconds | minutes })`, `toBeBefore`, `toBeAfter`, `toBeBetween` and `toBeSameDay(expected, timeZone?)`, which take a `Date`, an ISO 8601 string or epoch milliseconds and state the gap ("2m 13s later than allowed"). All of them work with `.not`, `ensure.soft`, `ensure.all`, `resolves` and `ensure.eventually`, and narrow `.value` like the existing matchers. The option and argument types (`LengthRange`, `DateLike`, `DateTolerance`, `LineExpectation`, `ContainOptions`, `SatisfyCheck`, `SatisfyAnyCheck`, `SortedOptionsOf`, `UniqueOptionsOf`, `ElementKey`, `ElementOf`) are exported.
- 18421bcad: Add `is.*` matcher values with Jest's names and meanings (`is.any`, `is.anything`, `is.objectContaining`, `is.arrayContaining`, `is.stringContaining`, `is.stringMatching`, `is.closeTo` and the `is.not.*` inverses). They work inside `toEqual`, `toStrictEqual`, `toMatchObject`, `toContainEqual` and `toHaveProperty(path, value)` at any depth, are typed, and print readably in failure diffs. Add `ensure.soft(subject)`, which collects failures instead of throwing, and `ensure.all(callback)`, a sync or async block that collects every failed assertion and throws one `EnsureAggregateError` with a structured `failures` list. `DeepExpected<T>` and `DeepPartialExpected<T>` opt in to type-checking an expected shape against the subject. `EnsureError` now carries its `label`. Hard `ensure(x)` stays the default and nothing existing changes.
- 5b1e84a01: Add the table matchers `toMatchTable`, `toMatchTableInAnyOrder` and `toContainTableRows`. They compare an array of objects with the step's `DataTable` (cells compared as text, never coerced) or with rows built in code (compared by value, so a cell may be an `is.*` matcher value at any depth). Only the table's columns are compared; a header matches a field by name, camel-cased name or dotted path, and a header that matches no field is an error with a did-you-mean. A failure prints the rows as a table with `-` and `+` prefixes, the wrong cells by path, and the closest row when a single cell differs. The matchers work with `.not`, `ensure.soft` and `ensure.all`. The `"matrix"` overloads of the `ensure.runtime` table helpers are marked `@deprecated`.
- 15e4d84f5: refactor(errors): `MatcherDefinitionError` (AM5002) and `UnawaitedAssertionError` (AM5001) extend `DiagnosticError` (D-115)

  The messages are unchanged. Each has `detail`, the text after the code, and `docs`, its section in the error-code reference. `UnawaitedAssertionError` keeps its `cause` out of enumerable properties, as every `AutomationError` does.

- f5f29a25b: feat(assertions): `extendEnsure(extension)` adds matchers to `ensure`, and `insideAll()` says whether an `ensure.all` block is running. The extension's matchers are methods of every chain the returned `ensure` makes: `.not`, `ensure.soft`, `ensure.all`, `each`, `map`, `pluck`, `prop`, `resolves` and `ensure.eventually` (with its soft form) carry them as built-ins do, and a matcher with a built-in's name replaces it in all of them. A matcher is `(subject, { isNot, label }, ...args) => void | Promise`, fails by throwing an `EnsureError` and honours `isNot` itself. Types are not extended (the host adds them).

  A matcher may be asynchronous. Its verdict belongs to the `ensure.all` block the chain was made in, and the block waits for it before it reports, so a failure that arrives late is listed with the rest. Under `resolves` and `eventually` the call waits for it. Outside a block it goes to the extension's `track` function, or, with none, the call throws a `TypeError` that names the fix. Additive: nothing changes for code that does not call `extendEnsure`.

  One behaviour to know: an `ensure.all` block with a synchronous callback returns a promise (instead of its value) only when an asynchronous custom matcher started in it. That promise is tracked like `resolves` is, so a step that does not await it fails with `AM5001`.

  A verdict that crashes (rejects with an error that is not an assertion failure) is rethrown by the block it belongs to, whenever it settled; a chain a view (`resolves`, `ensure.eventually`) returned is an ordinary chain, so an asynchronous matcher called on it is tracked like any other.

  An asynchronous custom matcher in the callback of `toSatisfyAll` or `toSatisfyAny`, which need each element's verdict before the next, throws a `TypeError` (the callback may not return a promise either), instead of every element reading as a pass.

  A soft chain (`ensure.soft`) that is not inside a block records an asynchronous verdict's failure into the step's collection, in the place the call had, and the host waits for it, so synchronous and asynchronous soft failures are listed together in call order. The same order holds in blocks.

  `extendEnsure` refuses a matcher named like a member of the chain the engine uses itself (`not`, `value`, `tap`, `resolves`, `then`, and internals such as `fail` and `state`) with a `MatcherDefinitionError` (`AM5002`), where such a matcher used to overwrite the engine's own method. `reservedMatcherNames()` and `isReservedMatcherName(name)` return the list, read from the chain. Replacing a built-in matcher stays allowed. The `resolves` and `eventually` views now offer only public matchers (`to...`) and the extension's. `ensure.soft.readable(subject)` is a soft chain whose `.value` is readable, carried through `.not`, matchers, `resolves` and `rejects`.

- d118451fe: A facet's `ensure(subject)` chain is typed as what it is: negated or not, by whether the facet is read as `ensure.<facet>` or `ensure.not.<facet>`. It is a `FacetChain<T>` (exported from `@autometa/autometa`; the engine's type is `EnsureEitherChain<T>` in `@autometa/assertions`): no matcher narrows it, `.value` is the subject as it was given, and `.not` is another chain of the same kind. Before, it was typed as the positive chain, so `ensure(x).toBeDefined().value` in a facet, and a chain a facet method returned, were typed as narrowed under `ensure.not.<facet>` as well, where the check had passed because it did not hold. **Breaking (types only):** a facet that read a narrowed value from `ensure(x)` no longer compiles; use `ensure.always(x)`, which is never negated and narrows. Nothing changes at run time.
- 05e97b012: Add the `@autometa/http/steps` shared engine and Tier 2 mapped business steps (`defineHttpSteps`, `httpOutcomeSteps`, `statusCodeParam`, `HttpStepsError`), D-37 fuzzy and property-aware `is.*` matchers (`ignored`, `present`, `absent`, `optional`, `nullable`, `arrayOf`, `schema`, `toBeUUID`, `toBeEmail`, `toBeURL`, `toBeJSON` and `is.not.*`), internal seam `@autometa/suite-tree/internal`, soft failure and fixture resolution helpers on the internal step context, and Standard Schema v1 / OpenAPI spec helpers (`HTTP.getSpec()`, `HTTP.template()`) on `@autometa/http`.

  **Breaking change in `@autometa/suite-tree` (`AM2529`).** Every `response(phrase)` slot in one node chain (across nodes and attached step packs) must now have a unique phrase, even when `@autometa/http/steps` or `httpOutcomeSteps` is not attached. Existing suites that reuse the same `response("Order")` phrase on two differently named slots (`created: response("Order")`, `lookedUp: response("Order")`) now throw `AM2529` at declaration time: give each distinct slot its own phrase (`"Create Order"` vs `"Look Up Order"`). Redeclaring the same slot name with the same phrase on a descendant node, or re-attaching the same pack instance on a descendant, remains valid.

- eba2474dc: An async assertion a hook does not await now fails that hook with `AM5001`, as it does a step. Before, the scenario
  passed, and a standalone run then died after its summary with an uncaught `EnsureError`. This covers every kind of
  hook, `BeforeRun`, `BeforeAll`, `AfterAll` and `AfterRun` included, and a suite tree's `cleanup.add` functions. A
  poll the hook left running stops with it.
  `ensure.soft` in a hook still fails at once.

  Hooks now run in a scope of their own, so `tryGetStepScope()` returns one inside a hook, not only inside a step. The
  scope's new `kind` is `"step"` or `"hook"`, and `ended` says whether it is over.

  The shared state `@autometa/executor/step-scope` is now at version 2. Its owner (`@autometa/executor`) and its reader
  (`@autometa/assertions`) move together: a process that holds copies from before and after this change fails with AM1021,
  instead of an older copy of the assertions taking a hook's scope for a step's and collecting `ensure.soft` failures there.

  In a suite-tree project the report is masked like any other failure: a registered secret in it is hidden, whether the
  forgotten check was in a step, a hook, a cleanup or a fixture's teardown.

### Patch Changes

- f84db2961: An `./internal` subpath, for `@autometa/http`: how a table matcher reads a column heading. Not public API.
- 6a931e738: fix(assertions): keep `.not` on the chain returned by `ensure.eventually` after a passing check. Previously `(await ensure.eventually(() => 1).not.toBe(2)).toBe(1)` passed because the returned chain dropped the negation. The same fix applies to the collected-failure path of `ensure.soft.eventually`.
- 8c26bb0f5: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/autometa` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- 7b863ac9b: Fixes the ES module build of `@autometa/autometa` failing to load under Playwright's loader with "Named export 'getPath' not found. The requested module '@jest/expect-utils' is a CommonJS module". These packages imported names from CommonJS dependencies (`@jest/expect-utils`, `jest-diff`, `jest-matcher-utils`, `closest-match`, `@babel/code-frame`, `esbuild`, `cli-highlight`, `yaml`), which Node resolves only for the names it can detect statically. They now read the names off the module namespace, which works under every loader and in the CommonJS build. `import { defineSuite } from "@autometa/autometa"` now works on every runner, Playwright included. `pnpm run verify:entrypoints` fails when a built ES module file imports a named export from a CommonJS-only dependency.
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

- 53f5350f6: `ensure.eventually(...)` that runs out of time or attempts shows what the failed matcher showed of the last value, not the value itself. For the built-in matchers that is the same value; for a custom matcher whose verdict chose less (`actual`), such as the HTTP matchers, which show a response's status and never the response with its request's headers, the `Last value:` line and the error's `actual` are that. `lastValue` still holds the raw value for code, and is no longer enumerable, so a reporter that prints the error does not print it.
- 4fe044d3b: Fix `toBeEmpty()` on plain objects so that own enumerable symbol keys count as properties. `ensure({ [Symbol("data")]: 1 }).toBeEmpty()` used to pass, because only string keys were counted. The failure message counts symbol keys too, and the assertions reference documents them.
- d56664af4: Fix `toBeSorted` so that incomparable keys always fail. The check stopped at the first out-of-order pair, so `ensure([2, 1, "a"]).not.toBeSorted()` passed without reporting that a number cannot be compared with a string. Every pair is now checked for comparability before the order is decided, with or without `.not`.
- 202ccae63: Test helpers are no longer published.
- 71334e0a8: The public API now explains itself in the editor: every export and public member of these packages has a summary, functions and the methods you call have an example that is type-checked against the source, and options say what they default to. Comments that described the behaviour wrongly are corrected. Comments only: nothing behaves differently.
- Updated dependencies [30858f253]
- Updated dependencies [8c26bb0f5]
- Updated dependencies [357705477]
- Updated dependencies [7fbd41886]
- Updated dependencies [89999cbd2]
- Updated dependencies [5d7ccb7d4]
- Updated dependencies [15e4d84f5]
- Updated dependencies [0c8261b34]
- Updated dependencies [897d8a142]
- Updated dependencies [8ededb1ed]
- Updated dependencies [1dde2163b]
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
- Updated dependencies [51411ed5f]
- Updated dependencies [212793aa2]
- Updated dependencies [62390c4bd]
- Updated dependencies [5df1a4541]
- Updated dependencies [606deadc7]
- Updated dependencies [521a6576d]
- Updated dependencies [83dceff75]
- Updated dependencies [8e66873a4]
- Updated dependencies [358fde4db]
- Updated dependencies [e6b5f88c7]
- Updated dependencies [9b341eb21]
- Updated dependencies [459a7f7b8]
- Updated dependencies [7c36d9be7]
- Updated dependencies [49bd2d10d]
- Updated dependencies [8ee6e82c2]
- Updated dependencies [2421ce209]
- Updated dependencies [dc81f1cfa]
- Updated dependencies [7fceebdc9]
- Updated dependencies [ae3b5d3ee]
- Updated dependencies [f8bfa32bc]
- Updated dependencies [3dc28696f]
- Updated dependencies [c5b0b06fe]
- Updated dependencies [d85bc5a91]
- Updated dependencies [d771b31ed]
- Updated dependencies [1b12183df]
- Updated dependencies [f545199e5]
- Updated dependencies [444d3d531]
- Updated dependencies [f6a6af76b]
- Updated dependencies [202ccae63]
- Updated dependencies [5c402dae9]
- Updated dependencies [6dab5d9ba]
- Updated dependencies [f6871287f]
- Updated dependencies [09aae0fa0]
- Updated dependencies [eba2474dc]
- Updated dependencies [7d190df36]
- Updated dependencies [041df415d]
- Updated dependencies [a70fb8723]
- Updated dependencies [5289b99c1]
- Updated dependencies [e7ac67526]
  - @autometa/executor@1.0.0-rc.6
  - @autometa/errors@1.0.0-rc.3
  - @autometa/gherkin@1.0.0-rc.3

## 1.0.0-rc.6

### Minor Changes

- 34bca15d: Add `toMatchObject`, `toHaveProperty(path, value?)`, string `toMatch(regex | substring)`, `toContain`, `toThrow(matcher?)` and an async `rejects.toThrow(matcher?)` to `ensure(...)`, all supporting `.not`, labels and plugin-level negation. Equality matchers (`toBe`) now accept the widened primitive of the received type (`"a" | "b"` accepts any `string`, a numeric literal union accepts any `number`) while still type-checking object types, and `toBeTruthy()` now narrows away falsy members of the value type.

### Patch Changes

- Updated dependencies [c49c8c8c]
- Updated dependencies [3e86a3ca]
- Updated dependencies [2b75f8c5]
- Updated dependencies [602da8b4]
- Updated dependencies [f46b07b9]
- Updated dependencies [2c80e858]
- Updated dependencies [9bdf2b6b]
  - @autometa/executor@1.0.0-rc.5
  - @autometa/scopes@1.0.0-rc.2
  - @autometa/cucumber-expressions@1.0.0-rc.3

## 1.0.0-rc.5

### Minor Changes

- a96d0fa7: Add fluent `ensure(...)` helpers for arrays/objects (`tap`, `map`, `each`, `pluck`, `prop`) and a `toBeTypeOf(...)` matcher. Improve `toBeInstanceOf(Array)` typing so chained array operations preserve element types.

## 1.0.0-rc.4

### Patch Changes

- @autometa/executor@1.0.0-rc.4

## 1.0.0-rc.3

### Patch Changes

- @autometa/executor@1.0.0-rc.3

## 1.0.0-rc.2

### Patch Changes

- Updated dependencies [194871e0]
- Updated dependencies [1bd3dbe5]
  - @autometa/injection@1.0.0-rc.2
  - @autometa/executor@1.0.0-rc.2
  - @autometa/gherkin@1.0.0-rc.2
  - @autometa/cucumber-expressions@1.0.0-rc.2

## 1.0.0-rc.1

### Patch Changes

- Roll prerelease tag to rc.1+ for the v1 rewrite packages (rc2 drop).
- Updated dependencies
  - @autometa/cucumber-expressions@1.0.0-rc.1
  - @autometa/executor@1.0.0-rc.1
  - @autometa/gherkin@1.0.0-rc.1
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
  - @autometa/cucumber-expressions@1.0.0-rc.0
  - @autometa/executor@1.0.0-rc.0
  - @autometa/gherkin@1.0.0-rc.0
  - @autometa/injection@1.0.0-rc.0
  - @autometa/scopes@1.0.0-rc.0

> Changelog initialized during the Autometa v1 rewrite. Earlier releases were tracked inside the combined Autometa documentation set.
