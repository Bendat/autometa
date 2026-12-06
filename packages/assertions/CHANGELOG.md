# @autometa/assertions

## 1.0.0-rc.7

### Major Changes

- 606deadc: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.

### Minor Changes

- 98dde261: Add `await ensure(promise).resolves.<matcher>(...)`, the async twin of `rejects`: it awaits a promise (or a function returning one) and checks the value with any chain matcher, with `.not` on either side, matcher values and the table matchers. A promise that rejects fails the check, with or without `.not`. Add `ensure.eventually(producer, { timeout, interval, attempts })`, which calls the producer again until the matcher passes. A producer that throws counts as a failed attempt, and the final failure (`EventuallyError`) shows the last value or error, the attempt count and the elapsed time. `ensure.soft.eventually(...)` and `ensure.all(...)` collect that failure, and like a soft chain it has no `.value`. Add `pollUntil` and `toMilliseconds`, the retry core and duration parser that `ensure.eventually` and `HTTP.poll` share; durations are milliseconds, strings such as `'500ms'` and `'30s'`, or `{ duration, unit }`. Inside a running step, an async matcher (`resolves`, `rejects`, `eventually`) that is never awaited now fails the step when it ends with an `AM5001` error (`UnawaitedAssertionError`) that names the matcher and its call site. Outside a step there is no detection.
- d30c3f7f: Add collection, string and date matchers whose failures name the element or value at fault and say why. Collections: `toSatisfyAll(check)` and `toSatisfyAny(check)` (a function that gets each element's chain, or an `is.*` matcher value; the failure names each element by index with the inner assertion's own message), `toContainExactly(items)` (any order, missing and unexpected items listed), `toContainInOrder(items)`, `toBeSorted({ by, order })` (the first pair out of order is shown), `toHaveUniqueItems({ by })`, `toBeEmpty()`, and a range form of `toHaveLength({ min, max })`. Strings: `toStartWith`, `toEndWith`, `toEqualIgnoringCase`, `toEqualIgnoringWhitespace`, `toMatchLines([...])`, the format checks `toBeJSON`, `toBeUUID`, `toBeEmail` and `toBeURL`, and `toContain(text, { ignoreCase: true })`. Dates: `toBeWithin(expected, { ms | seconds | minutes })`, `toBeBefore`, `toBeAfter`, `toBeBetween` and `toBeSameDay(expected, timeZone?)`, which take a `Date`, an ISO 8601 string or epoch milliseconds and state the gap ("2m 13s later than allowed"). All of them work with `.not`, `ensure.soft`, `ensure.all`, `resolves` and `ensure.eventually`, and narrow `.value` like the existing matchers. The option and argument types (`LengthRange`, `DateLike`, `DateTolerance`, `LineExpectation`, `ContainOptions`, `SatisfyCheck`, `SatisfyAnyCheck`, `SortedOptionsOf`, `UniqueOptionsOf`, `ElementKey`, `ElementOf`) are exported.
- 18421bca: Add `is.*` matcher values with Jest's names and meanings (`is.any`, `is.anything`, `is.objectContaining`, `is.arrayContaining`, `is.stringContaining`, `is.stringMatching`, `is.closeTo` and the `is.not.*` inverses). They work inside `toEqual`, `toStrictEqual`, `toMatchObject`, `toContainEqual` and `toHaveProperty(path, value)` at any depth, are typed, and print readably in failure diffs. Add `ensure.soft(subject)`, which collects failures instead of throwing, and `ensure.all(callback)`, a sync or async block that collects every failed assertion and throws one `EnsureAggregateError` with a structured `failures` list. `DeepExpected<T>` and `DeepPartialExpected<T>` opt in to type-checking an expected shape against the subject. `EnsureError` now carries its `label`. Hard `ensure(x)` stays the default and nothing existing changes.
- 5b1e84a0: Add the table matchers `toMatchTable`, `toMatchTableInAnyOrder` and `toContainTableRows`. They compare an array of objects with the step's `DataTable` (cells compared as text, never coerced) or with rows built in code (compared by value, so a cell may be an `is.*` matcher value at any depth). Only the table's columns are compared; a header matches a field by name, camel-cased name or dotted path, and a header that matches no field is an error with a did-you-mean. A failure prints the rows as a table with `-` and `+` prefixes, the wrong cells by path, and the closest row when a single cell differs. The matchers work with `.not`, `ensure.soft` and `ensure.all`. The `"matrix"` overloads of the `ensure.runtime` table helpers are marked `@deprecated`.

### Patch Changes

- 6a931e73: fix(assertions): keep `.not` on the chain returned by `ensure.eventually` after a passing check. Previously `(await ensure.eventually(() => 1).not.toBe(2)).toBe(1)` passed because the returned chain dropped the negation. The same fix applies to the collected-failure path of `ensure.soft.eventually`.
- 8c26bb0f: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/core` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- 4fe044d3: Fix `toBeEmpty()` on plain objects so that own enumerable symbol keys count as properties. `ensure({ [Symbol("data")]: 1 }).toBeEmpty()` used to pass, because only string keys were counted. The failure message counts symbol keys too, and the assertions reference documents them.
- d56664af: Fix `toBeSorted` so that incomparable keys always fail. The check stopped at the first out-of-order pair, so `ensure([2, 1, "a"]).not.toBeSorted()` passed without reporting that a number cannot be compared with a string. Every pair is now checked for comparability before the order is decided, with or without `.not`.
- Updated dependencies [8c26bb0f]
- Updated dependencies [35770547]
- Updated dependencies [7fbd4188]
- Updated dependencies [af891810]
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
- Updated dependencies [5b1e84a0]
- Updated dependencies [018f686e]
- Updated dependencies [2c356adf]
- Updated dependencies [5462ca51]
- Updated dependencies [39a36a48]
- Updated dependencies [88baf72c]
- Updated dependencies [606deadc]
- Updated dependencies [0d23fe30]
- Updated dependencies [7b7a1986]
- Updated dependencies [ae247cbe]
- Updated dependencies [ac376fad]
- Updated dependencies [1a59ea2e]
- Updated dependencies [f545199e]
- Updated dependencies [0066796c]
  - @autometa/cucumber-expressions@1.0.0-rc.4
  - @autometa/executor@1.0.0-rc.6
  - @autometa/gherkin@1.0.0-rc.3
  - @autometa/injection@1.0.0-rc.3
  - @autometa/scopes@1.0.0-rc.3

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
