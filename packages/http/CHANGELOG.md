# @autometa/http

## 2.0.0-rc.7

### Major Changes

- 606deadc: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.

### Minor Changes

- 1f406f78: Add the HTTP exchange ledger: `ledgerPlugin()` records each call of a client as one `application/vnd.autometa.http-exchange+json` attachment on the step or hook that made it (method, template, status, duration, attempts, the names of the query parameters and headers, the step (the attachment itself links to its test step, test case and pickle); never a header, query or body value), and `scenarioExchanges()` returns the records of the scenario running now. The record also lists `fields`: the paths and JSON types of a JSON response body (never values; maps whose keys may be data collapse to `path.*`; capped at 8 levels and 200 paths with `fieldsTruncated`), taken when the response arrives and before any hook or validator reads it. A retried call is one record whose `attempts` counts the tries. Outside an Autometa run the plugin does nothing and the client behaves as before.

  Plugin callbacks now receive `exchange` (`{ key, attempt }`): the same `key` for every attempt of one call and a 1-based attempt number. A plugin can add `onParsed`, called for each attempt right after its body is parsed and before `onReceive` hooks and schema validation. A plugin can also add `onSettled`, called once when the call is over (after the last attempt, with the response when one arrived and the error when the call failed), so it can record a call as a whole: `onResponse` and `onError` also fire for attempts that are retried, and a response can be followed by a retry when a later plugin throws. `HTTPRequest` gains an optional `template` (the path template the request was built from; nothing sets it yet, a plugin can).

  Add `HTTP_EXCHANGE_STRICT_SCHEMA`: the record's JSON Schema with `additionalProperties: false` on every object, which this package's own tests validate with so that an undeclared field (a header value, a URL) fails. `HTTP_EXCHANGE_SCHEMA` stays tolerant of unknown fields, for readers.

- 5b804345: Define the HTTP exchange record that the ledger will write (OpenAPI design 7.1): `HttpExchangeRecord` (`version: 1`, like every Autometa record), its JSON Schema `HTTP_EXCHANGE_SCHEMA`, the `HTTP_EXCHANGE_MEDIA_TYPE` (`application/vnd.autometa.http-exchange+json`) and `httpExchangeAttachment(record)`. A record holds the method, the path template when the request had one, the status, the duration, the attempts, the names of the query parameters and headers sent, and the step it was made in (the attachment itself links to the test step, test case and pickle). It never holds a header or body value. Nothing writes the record yet.
- 98dde261: `HTTP.poll` now runs on the retry core it shares with `ensure.eventually` (`pollUntil` from `@autometa/assertions`). Its options, errors and timing are unchanged, and `timeout` and `interval` also accept strings such as `'500ms'`, `'30s'` and `'2m'` (type `Duration`).
- 0c7157b4: Attach an OpenAPI spec to an HTTP client and name the operation of each ledger record. `HTTP.create({ spec })` and `http.withSpec(spec)` give a client a spec (derived clients inherit it), and the ledger fills `spec`, `specHash`, `template`, `operationId` and `match` (`matched`, or `undocumented` when the spec has no such operation) in each exchange record, plus `ambiguous: true` when the match needed the tie-break between templates. A record still never holds the path that was requested, only the spec's template. Plugins see the spec as `exchange.spec`. `@autometa/http` takes any `HttpSpec` (`name`, `hash`, `match(method, path)`); it does not depend on `@autometa/openapi`.

  `@autometa/openapi`: a spec handle (`loadSpec`, `createSpec`) gains `match(method, path)`, and `createMatcher(operations, servers)` is exported. It matches a method and a path relative to the client's base URL: concrete paths first, then the template with the fewest parameter segments, then the longest literal prefix; the first `servers` path prefix is stripped; a query string is ignored.

- 7a3849cc: feat(cli): `autometa steps` imports step files in introspection mode, and review fixes

  - `autometa steps` loads the project in introspection mode, as the `run` preflight does: importing a step file cannot connect, spawn, listen or write outside the temp and cache folders. What a file did is a warning (AM1101 to AM1105) in the report, printed as in the preflight; `--strict` exits 4 on them. A file stopped half-way is listed under "Not checked" (JSON: `unchecked`), and the undefined steps it may define are left out. A file that throws, or calls a guarded API (AM1108), exits 3 and the message names the file and what it threw.
  - `@autometa/http` refuses to send a request while a project is being imported (AM1108), the first caller of `guardIntrospection`'s contract.
  - A step file that fails on a module only the runner resolves (a Vite alias, a runner-mapped path) gets an AM1109 detail saying that Autometa imports step files with jiti, not through the runner.
  - A feature glob that matches no file now selects nothing instead of the whole project (`autometa steps`, the preflight and the manifest).
  - Warnings in the `steps` text report show the definition's file and line (AM2106 and the other plan warnings).
  - The loader (`importIntrospected`) now collects unhandled rejections raised while a file is imported, and in the tick after, as that file's findings (AM1108 for a guard refusal, else AM1109) instead of letting Node end the process, then restores the previous listeners. An unawaited `http.poll()` or any async function that calls the guard is covered.

### Patch Changes

- 8c26bb0f: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/core` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- Updated dependencies [98dde261]
- Updated dependencies [d30c3f7f]
- Updated dependencies [6a931e73]
- Updated dependencies [18421bca]
- Updated dependencies [5b1e84a0]
- Updated dependencies [8c26bb0f]
- Updated dependencies [4fe044d3]
- Updated dependencies [d56664af]
- Updated dependencies [606deadc]
- Updated dependencies [09aae0fa]
  - @autometa/assertions@1.0.0-rc.7
  - @autometa/errors@1.0.0-rc.3
  - @autometa/status-codes@1.0.0-rc.2

## 2.0.0-rc.6

### Minor Changes

- 915b66fb: Add `HTTP.poll({ until, interval, timeout | attempts })` to re-send a request until a predicate on the response passes, throwing `HTTPPollTimeoutError` (with the last response attached) when the budget is exhausted. Add an optional `backoff` (`"fixed" | "linear" | "exponential"`) to `retry(...)`; the default remains linear, so existing behaviour is unchanged.

### Patch Changes

- Updated dependencies [34bca15d]
  - @autometa/assertions@1.0.0-rc.6

## 2.0.0-rc.5

### Patch Changes

- Updated dependencies [a96d0fa7]
  - @autometa/assertions@1.0.0-rc.5

## 2.0.0-rc.4

### Patch Changes

- @autometa/assertions@1.0.0-rc.4

## 2.0.0-rc.3

### Patch Changes

- @autometa/assertions@1.0.0-rc.3

## 2.0.0-rc.2

### Minor Changes

- 1bd3dbe5: feat(http): add response transform helper

  - New `HTTP.transform(...)` helper to project a response into another shape.
  - Transformer runs after parsing and schema validation.
  - Useful for mapping to domain models while keeping return type inference.

### Patch Changes

- Updated dependencies [194871e0]
  - @autometa/errors@1.0.0-rc.2
  - @autometa/assertions@1.0.0-rc.2

## 2.0.0-rc.1

### Patch Changes

- Roll prerelease tag to rc.1+ for the v1 rewrite packages (rc2 drop).
- Updated dependencies
  - @autometa/assertions@1.0.0-rc.1
  - @autometa/errors@1.0.0-rc.1
  - @autometa/status-codes@1.0.0-rc.1

## 2.0.0-rc.0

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
  - @autometa/errors@1.0.0-rc.0
  - @autometa/status-codes@1.0.0-rc.0

## 1.4.20

### Patch Changes

- Updated dependencies [8df323c]
  - @autometa/injection@0.1.5
  - @autometa/dto-builder@0.13.11
  - @autometa/app@0.4.2

## 1.4.19

### Patch Changes

- Updated dependencies [da669a3]
  - @autometa/injection@0.1.4
  - @autometa/app@0.4.1
  - @autometa/dto-builder@0.13.10

## 1.4.18

### Patch Changes

- Updated dependencies [7440e9f]
  - @autometa/app@0.4.0

## 1.4.17

### Patch Changes

- Updated dependencies [1d3f84e]
  - @autometa/app@0.3.5

## 1.4.16

### Patch Changes

- f60af5c: fix(http): dynamic headers could not be replaced with static headers

## 1.4.15

### Patch Changes

- fdc17af: fix: params setter only accept string values

## 1.4.14

### Patch Changes

- d759d5c: fix: value.replace is not a function when allowPlainText is false

## 1.4.13

### Patch Changes

- Updated dependencies [603d0d0]
  - @autometa/dto-builder@0.13.9

## 1.4.12

### Patch Changes

- 0a250f4: regression

## 1.4.11

### Patch Changes

- b579743: fix(http): options not derived

## 1.4.10

### Patch Changes

- dbc0eda: feat(http): allow client options to be created with `sharedOptions`

## 1.4.9

### Patch Changes

- 2aee2a4: fix(http): spread and array parameters not passed correctly
- 2aee2a4: fix(http): spread and array parameters not passed correctly
- Updated dependencies [2aee2a4]
  - @autometa/injection@0.1.3
  - @autometa/dto-builder@0.13.8
  - @autometa/app@0.3.4

## 1.4.8

### Patch Changes

- 536004e: fix: injection errors and http client hooks

  - The new dependency injection library sometimes returned class prototypes instead of class instances due to inconsistent caching of decorated types.
  - HTTP client hooks were not executing when certain builder methods were called.

- Updated dependencies [536004e]
- Updated dependencies [bac2661]
  - @autometa/dto-builder@0.13.7
  - @autometa/injection@0.1.2
  - @autometa/app@0.3.3

## 1.4.7

### Patch Changes

- cccedea: fix(http): dynamic headers not deriving and resolving correctly
- Updated dependencies [cccedea]
  - @autometa/dto-builder@0.13.6

## 1.4.6

### Patch Changes

- Updated dependencies [db87a56]
  - @autometa/dto-builder@0.13.5

## 1.4.5

### Patch Changes

- Updated dependencies [ae7e34f]
  - @autometa/dto-builder@0.13.4

## 1.4.4

### Patch Changes

- Updated dependencies
  - @autometa/dto-builder@0.13.3

## 1.4.3

### Patch Changes

- Updated dependencies
  - @autometa/dto-builder@0.13.2

## 1.4.2

### Patch Changes

- Updated dependencies [95512a3]
  - @autometa/dto-builder@0.13.1

## 1.4.1

### Patch Changes

- 16634f7: fix(HTTP): dynamic headers not passable nor resolving

## 1.4.0

### Minor Changes

- 7e9d2bc: feat: Table Documents

  Introduces a new way of handling tables which are horizontal (HTable) or vertical (VTable) which maps
  the headers of a table to an object properties, defined using a class.

  [docs](https://bendat.github.io/autometa/docs/cucumber/test_runner/datatables#table-documents)

### Patch Changes

- Updated dependencies [7e9d2bc]
  - @autometa/dto-builder@0.13.0

## 1.3.0

### Minor Changes

- 82168a2: fix: `onRecievedResponse` hook not running when response failed schema validation

  - Renamed hooks to `onSend` and `onRecieve`
  - Rewrote HTTP fixture logic to be constructable and derivable.
    - `new HTTP().sharedRoute('v1')` constructs a single instance of HTTP with route `v1`
    - `new HTTP().sharedRoute('v1').route('user') derives a new HTTP fixture which inherits 'v1' and adds 'user' locally.
  - Support for list based params with `paramList` and `sharedParamList`
  - Added default schemas for use with simple response types like null, boolean, number etc

### Patch Changes

- Updated dependencies [d563916]
  - @autometa/dto-builder@0.12.0
  - @autometa/injection@0.1.1
  - @autometa/app@0.3.2

## 1.2.1

### Patch Changes

- Updated dependencies [6c4bb8d]
  - @autometa/app@0.3.1

## 1.2.0

### Minor Changes

- 98d911f: feat: replace tsyringe with custom DI solution

### Patch Changes

- Updated dependencies [98d911f]
  - @autometa/injection@0.1.0
  - @autometa/app@0.3.0

## 1.1.0

### Minor Changes

- 4bbe6fc: feat: support factory function for shared headers

## 1.0.14

### Patch Changes

- Updated dependencies [3fe2ad4]
  - @autometa/errors@0.2.2
  - @autometa/app@0.2.4

## 1.0.13

### Patch Changes

- Updated dependencies [3493bb6]
  - @autometa/errors@0.2.1
  - @autometa/app@0.2.3

## 1.0.12

### Patch Changes

- Updated dependencies [8ec0cdc]
  - @autometa/app@0.2.2

## 1.0.11

### Patch Changes

- @autometa/app@0.2.1

## 1.0.10

### Patch Changes

- Updated dependencies [b5ce008]
- Updated dependencies [8f116d9]
  - @autometa/errors@0.2.0
  - @autometa/app@0.2.0

## 1.0.9

### Patch Changes

- a7b715a: fix: return empty string bodies without allowPlainText

## 1.0.8

### Patch Changes

- 3390c77: fix: RequestState uses objects instead of maps

## 1.0.7

### Patch Changes

- b992a2b: fix: HTTPResponse should be exported

## 1.0.6

### Patch Changes

- 469f0cb: refactor: http client refactor

## 1.0.5

### Patch Changes

- 3a8b32f: fix: improper handling of strings when parsing

## 1.0.4

### Patch Changes

- 79a672d: fix: JSON.parse responses

## 1.0.3

### Patch Changes

- ef91448: fix: http client return undefined

## 1.0.2

### Patch Changes

- 9870641: fix: allow empty plaintext response without flagging it

## 1.0.1

### Patch Changes

- e9a8dc8: fix: parsing numbers from raw response string

## 1.0.0

### Major Changes

- c7b973f: fix: onRecieve hooks not executing if schema validation fails

## 0.1.2

### Patch Changes

- 815b324: Fix: incorrectly imported cli-highlight package

## 0.1.1

### Patch Changes

- 2ec3670: fix: http client accepts any input and converts it to a string

## 0.1.0

### Minor Changes

- 04ed85d: feat: added HTP client based on axios

### Patch Changes

- Updated dependencies [04ed85d]
  - @autometa/status-codes@0.4.1
  - @autometa/errors@0.1.4
  - @autometa/app@0.1.13
