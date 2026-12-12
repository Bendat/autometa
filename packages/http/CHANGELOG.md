# @autometa/http

## 2.0.0-rc.7

### Major Changes

- 28c6f7ae8: `httpClient()` brings the HTTP matchers and `ensure.http.last(...)` to the node that declares it and every node below, so a step asserts on a response with `ensure(res).toHaveStatus(202)`, `toHaveHeader`, `toBeCacheable` and `toHaveCorrelationId` and writes nothing to register them. They are `defineMatcher` values: `.not`, `is`, soft nodes, `ensure.all` and `eventually` come from the engine. `httpMatchers` (and the type `HttpMatchers`) are exported from `@autometa/http/runner` and `@autometa/core`, for a tree that has no `httpClient()` and opts in with `assertions: { matchers: { ...httpMatchers } }` (such a tree has no `ensure.http`, which needs the ledger). `httpClient()` is now typed `BringingFixtureDef`, and `HttpBrings` names what it brings.

  `toHaveStatus` narrows: on a hard, positive chain, a status, a class or a list of them narrows a response union typed by `.returns({ ... })`, as `res.expect(...)` does, so `ensure(res).toHaveStatus(202).value.data` is the 202 body. `ensure.http.last(...)` is read both ways (`ensure.not.http` too), so its chain is a `FacetChain` and proves nothing about the reply.

  `toHaveStatus` takes the grammar of `res.expect(...)`, through the same parser: a status, a class, a reason name, a comparison, or a list of these, any of which will do. **A list of two numbers means "either" here**: `toHaveStatus([200, 299])` is a 200 or a 299, where `ensureHttp(res).toHaveStatus([200, 299])` read it as the range. Write `"2xx"` or `">=200"` for a range. A bad expectation fails with AM4104, which now names the call that was given it (`toHaveStatus(...) was given ...`).

  A failed HTTP matcher shows the status, the header's value or the parsed `Cache-Control` directives after `Received:`, and never the response, which holds its request and its headers. `@autometa/http` exports the checks behind the matchers (`httpChecks`, `HttpCheckVerdict`), pure functions with no suite-tree import; `NarrowByStatus` and `StatusNarrowing` are exported from `/runner` for package authors.

  `ensureHttp`, `httpAssertionsPlugin` and their types are removed in the same release, with no alias (see the changeset `remove-ensure-http`); `ensure.http(res)` is gone too. A matcher of your own can also clash: a node with `httpClient()` that declares a matcher of its own named `toHaveStatus`, `toHaveHeader`, `toBeCacheable` or `toHaveCorrelationId` (a different value from `httpMatchers`' own) now fails with AM2502, as does one below it. Rename it, or drop it if it was `httpMatchers`' own.

- 606deadc7: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.
- 9b68b80e0: Remove the old HTTP assertion API, with no alias and no deprecation. The HTTP matchers are now `defineMatcher` values that `httpClient()` brings (see `http-matchers-brought`), so these have no caller left:

  - `ensureHttp(response, options)`, and its chain type `HttpEnsureChain`. Use `ensure(response).toHaveStatus(...)`, `toHaveHeader`, `toBeCacheable` and `toHaveCorrelationId` on a node with `httpClient()`, or with `...httpMatchers` in its `assertions.matchers`.
  - `ensureHttp(res, { negated: true })` and `ensure.not.http(res)`: use `ensure(res).not`.
  - `ensure.http(res)`, and `httpAssertionsPlugin()` with its facet type `HttpAssertionsFacet`: `ensure(res)` needs no plugin to register.
  - `StatusExpectation`: use `ExpectedStatus`. The expectation is the grammar of `res.expect(...)`, so the range `[200, 299]` is now "either of these two statuses"; write `"2xx"` or `">=200"` for a range, and a comparison or a class in place of `{ min, max }` or a predicate.
  - `fromHttpResponse(res)` and `fromFetchResponse(res, data)`: pass the response itself. `HttpResponseLike` takes an `HTTPResponse`, a fetch `Response` or an axios response.

  `ensure.http.last(filter)` is unchanged, on a node with `httpClient()`. `lastHttpResponse`, `HttpExchangeFilter`, `scenarioExchanges`, `HttpResponseLike`, `HeaderExpectation`, `CacheControlExpectation` and `ExpectedStatus` stay. The migration guide has the table of rows, in its section on HTTP assertions.

### Minor Changes

- 8c3da4753: `httpClient(options | (world) => options)` from the new `@autometa/http/runner` entry point is the HTTP client as a package fixture of the suite tree: `http` at the top of the world, one client per scenario unless a scope is given. Base URL and headers come from the typed `env`. Every call through it, and through any client derived from it, is recorded in the exchange ledger (`scenarioExchanges()` lists the calls in the order they were made) and cancelled when the fixture's scope ends, after the scope's cleanups have run, so a cleanup can still call the client. `capture: true` also attaches a rendering of each exchange, and the request and response an `HTTPError` holds, with `.secret()` env values masked: in headers, URLs (written, URL-encoded or form-encoded) and bodies (masked before they are cut, bytes shown as text), and in the credentials of a Basic `Authorization` header.

  `HTTP.create` and the new `client.with({ baseUrl, headers, timeout, retry, spec, signal, transport })` take the same settings, `withoutHeader(name)` drops an inherited header, and a header whose value is `undefined` is skipped. Header names are now case-insensitive when they are set, replaced or removed (`Api-Key` replaces an inherited `api-key`, and so does a per-call `headers` value). An abort of the client's or the call's signal during a retry's backoff (or while its `delay` or `retryOn` callback is pending) ends the wait and rejects at once.

  **A change to `use()`, for existing users.** `use(plugin)` now registers the plugin on the client it is called on and on clients derived from it afterwards. It no longer reaches a client derived from it before the call, and a `use()` on a derived client no longer reaches the client it was derived from or its siblings (before, every client in a family shared one plugin list). Migrate by calling `use()` before deriving (`HTTP.create(...).use(plugin).route("orders")`), or by calling it on the derived client; `HTTP.create({ plugins })` and `HTTP.registerSharedPlugin` are unchanged. The reference shows a before and after. Axios and fetch transports merge a per-call `headers` option case-insensitively. The built `@autometa/http/runner` shares one copy of `HTTP` and of the error classes with `@autometa/http`. `@autometa/suite-tree` and `@autometa/env` are optional peer dependencies, needed only by `@autometa/http/runner`; the main entry imports neither.

- 1f406f786: Add the HTTP exchange ledger: `ledgerPlugin()` records each call of a client as one `application/vnd.autometa.http-exchange+json` attachment on the step or hook that made it (method, template, status, duration, attempts, the names of the query parameters and headers, the step (the attachment itself links to its test step, test case and pickle); never a header, query or body value), and `scenarioExchanges()` returns the records of the scenario running now. The record also lists `fields`: the paths and JSON types of a JSON response body (never values; maps whose keys may be data collapse to `path.*`; capped at 8 levels and 200 paths with `fieldsTruncated`), taken when the response arrives and before any hook or validator reads it. A retried call is one record whose `attempts` counts the tries. Outside an Autometa run the plugin does nothing and the client behaves as before.

  Plugin callbacks now receive `exchange` (`{ key, attempt }`): the same `key` for every attempt of one call and a 1-based attempt number. A plugin can add `onParsed`, called for each attempt right after its body is parsed and before `onReceive` hooks and schema validation. A plugin can also add `onSettled`, called once when the call is over (after the last attempt, with the response when one arrived and the error when the call failed), so it can record a call as a whole: `onResponse` and `onError` also fire for attempts that are retried, and a response can be followed by a retry when a later plugin throws. `HTTPRequest` gains an optional `template` (the path template the request was built from; nothing sets it yet, a plugin can).

  Add `HTTP_EXCHANGE_STRICT_SCHEMA`: the record's JSON Schema with `additionalProperties: false` on every object, which this package's own tests validate with so that an undeclared field (a header value, a URL) fails. `HTTP_EXCHANGE_SCHEMA` stays tolerant of unknown fields, for readers.

- 5b804345e: Define the HTTP exchange record that the ledger will write (OpenAPI design 7.1): `HttpExchangeRecord` (`version: 1`, like every Autometa record), its JSON Schema `HTTP_EXCHANGE_SCHEMA`, the `HTTP_EXCHANGE_MEDIA_TYPE` (`application/vnd.autometa.http-exchange+json`) and `httpExchangeAttachment(record)`. A record holds the method, the path template when the request had one, the status, the duration, the attempts, the names of the query parameters and headers sent, and the step it was made in (the attachment itself links to the test step, test case and pickle). It never holds a header or body value. Nothing writes the record yet.
- 98dde2613: `HTTP.poll` now runs on the retry core it shares with `ensure.eventually` (`pollUntil` from `@autometa/assertions`). Its options, errors and timing are unchanged, and `timeout` and `interval` also accept strings such as `'500ms'`, `'30s'` and `'2m'` (type `Duration`).
- 366cd9f79: Add `.raw(body)`, which sends exactly the bytes it is given: a string, an `ArrayBuffer`, a typed array or a `Buffer`, with no JSON encoding and no content type of its own (an explicit `.header("content-type", ...)` says what the bytes are), on the fetch and the axios transport alike. It is for sending a malformed or hand-built payload on purpose. An object is refused with AM4106, which points to `.data(...)`. Add `ensure.http.last({ method, path, operationId })` to the HTTP assertions facet, and `lastHttpResponse(filter)` as the plain query behind it: the response of the last call the running scenario made that matches the filter, matched on the method (any case), the route template or the requested path, and the operation id. The ledger keeps the response and the requested path in memory, per scenario, and writes neither into the report. A filter that is empty, matches nothing, or matches a call that got no response fails with AM4107, listing the scenario's exchanges by method, template and status, with any URL masked like the one in an `HTTPStatusError`. Putting `ensure.http` on the suite tree's `ensure` is a separate change.
- 15f6f1e5c: Add `res.expect(...)`, a hard precondition on a response's status. It takes a status (`202`), a status class (`"2xx"`), a reason name (`"Created"`), a comparison (`"<500"`) or a list of these, returns the response when the status matches, and otherwise throws an `HTTPStatusError` (AM4103) with the method, URL and status (masked like the request it holds) and the exchange attached. A status, a class or a list narrows `res.status` and `res.data` on a request typed by `.returns({ ... })`. A response with the wrong status still resolves, so a step that never checks it passes; `.expect` is how it checks. An expectation that is not one fails with AM4104. The HTTP error classes move to their own module and are re-exported unchanged.
- d6408eab9: Add `.returns({ 200: Schema, "4xx": Problem })` to the request builder: it validates each response against the schema for its status (or its status class) and types the result as a union discriminated by `status`, so `res.status === 202` narrows `res.data`. A status-class schema accepts an empty body. Add `.returns<T>()`, the one visible cast, which validates nothing. A request without `.returns` still resolves with `HTTPResponse<unknown>`. `HTTPResponse` gains a second type parameter for its status, defaulting to `StatusCode`, so existing `HTTPResponse<Body>` annotations compile unchanged.

  Deprecated, and still working: the generic on the verbs, `fetchWith` and `poll` (`get<MenuReply>()`), which was a cast, and `.schema(...)`, which `.returns` replaces. `.poll({ until })` now receives the typed response.

- fdcdb4c57: Add `.path({ ... })` for route templates written with `{placeholders}`, as OpenAPI writes them: `http.route("v1/jobs/{jobId}").path({ jobId })`. The values are percent-encoded into the URL, and the request takes the route as its template, which the ledger records. The compiler checks the keys against the route and refuses the verb until every placeholder has a value; a route built at run time fails with AM4101 or AM4102 instead. `.route(...)` segments written with `{braces}` that `.path` never fills now fail at send with AM4101 rather than going out with the braces in the URL.
- 8a036353b: Add the Tier 1 technical HTTP step pack (`httpSteps`) and `.with({ http, space, payloadDir, schemas, fields, responsePhrase, name })` on `@autometa/http/steps`, providing Karate-style request draft steps, file payloads (`Given the request body is the file {string}`), saved response chaining (`#(saved.data.field)`), and fuzzy matcher / status / header assertions with pack-private response slot isolation.
- 05e97b012: Add the `@autometa/http/steps` shared engine and Tier 2 mapped business steps (`defineHttpSteps`, `httpOutcomeSteps`, `statusCodeParam`, `HttpStepsError`), D-37 fuzzy and property-aware `is.*` matchers (`ignored`, `present`, `absent`, `optional`, `nullable`, `arrayOf`, `schema`, `toBeUUID`, `toBeEmail`, `toBeURL`, `toBeJSON` and `is.not.*`), internal seam `@autometa/suite-tree/internal`, soft failure and fixture resolution helpers on the internal step context, and Standard Schema v1 / OpenAPI spec helpers (`HTTP.getSpec()`, `HTTP.template()`) on `@autometa/http`.

  **Breaking change in `@autometa/suite-tree` (`AM2529`).** Every `response(phrase)` slot in one node chain (across nodes and attached step packs) must now have a unique phrase, even when `@autometa/http/steps` or `httpOutcomeSteps` is not attached. Existing suites that reuse the same `response("Order")` phrase on two differently named slots (`created: response("Order")`, `lookedUp: response("Order")`) now throw `AM2529` at declaration time: give each distinct slot its own phrase (`"Create Order"` vs `"Look Up Order"`). Redeclaring the same slot name with the same phrase on a descendant node, or re-attaching the same pack instance on a descendant, remains valid.

- 0c7157b45: Attach an OpenAPI spec to an HTTP client and name the operation of each ledger record. `HTTP.create({ spec })` and `http.withSpec(spec)` give a client a spec (derived clients inherit it), and the ledger fills `spec`, `specHash`, `template`, `operationId` and `match` (`matched`, or `undocumented` when the spec has no such operation) in each exchange record, plus `ambiguous: true` when the match needed the tie-break between templates. A record still never holds the path that was requested, only the spec's template. Plugins see the spec as `exchange.spec`. `@autometa/http` takes any `HttpSpec` (`name`, `hash`, `match(method, path)`); it does not depend on `@autometa/openapi`.

  `@autometa/openapi`: a spec handle (`loadSpec`, `createSpec`) gains `match(method, path)`, and `createMatcher(operations, servers)` is exported. It matches a method and a path relative to the client's base URL: concrete paths first, then the template with the fewest parameter segments, then the longest literal prefix; the first `servers` path prefix is stripped; a query string is ignored.

- 7a3849cc2: feat(cli): `autometa steps` imports step files in introspection mode, and review fixes

  - `autometa steps` loads the project in introspection mode, as the `run` preflight does: importing a step file cannot connect, spawn, listen or write outside the temp and cache folders. What a file did is a warning (AM1101 to AM1105) in the report, printed as in the preflight; `--strict` exits 4 on them. A file stopped half-way is listed under "Not checked" (JSON: `unchecked`), and the undefined steps it may define are left out. A file that throws, or calls a guarded API (AM1108), exits 3 and the message names the file and what it threw.
  - `@autometa/http` refuses to send a request while a project is being imported (AM1108), the first caller of `guardIntrospection`'s contract.
  - A step file that fails on a module only the runner resolves (a Vite alias, a runner-mapped path) gets an AM1109 detail saying that Autometa imports step files with jiti, not through the runner.
  - A feature glob that matches no file now selects nothing instead of the whole project (`autometa steps`, the preflight and the manifest).
  - Warnings in the `steps` text report show the definition's file and line (AM2106 and the other plan warnings).
  - The loader (`importIntrospected`) now collects unhandled rejections raised while a file is imported, and in the tick after, as that file's findings (AM1108 for a guard refusal, else AM1109) instead of letting Node end the process, then restores the previous listeners. An unawaited `http.poll()` or any async function that calls the guard is covered.

### Patch Changes

- 3142b5a80: Preserve literal technical request paths and absolute URL targets, retain customized pack client types and distinct default response phrases, and normalize file error paths on Windows.
- 8c26bb0f5: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/core` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- 7b863ac9b: Fixes the ES module build of `@autometa/core` failing to load under Playwright's loader with "Named export 'getPath' not found. The requested module '@jest/expect-utils' is a CommonJS module". These packages imported names from CommonJS dependencies (`@jest/expect-utils`, `jest-diff`, `jest-matcher-utils`, `closest-match`, `@babel/code-frame`, `esbuild`, `cli-highlight`, `yaml`), which Node resolves only for the names it can detect statically. They now read the names off the module namespace, which works under every loader and in the CommonJS build. `import { defineSuite } from "@autometa/core"` now works on every runner, Playwright included. `pnpm run verify:entrypoints` fails when a built ES module file imports a named export from a CommonJS-only dependency.
- 7b6311518: An empty response body under a status-class schema (`.returns({ "4xx": ... })`) is now `undefined`, as the type says, not `null`. The transport still reports `null`, and a schema for one status still validates an empty body.
- 99d2eaabc: Trimming the slashes of a route, a base URL or a path no longer uses a regex, which took time quadratic in a long run of `/` in the middle of a value. The result is the same. A run of 100,000 slashes now finishes at once.
- 115dbd20a: A failed check in a mapped HTTP step (`@autometa/http/steps`) is now an `EnsureError` from `@autometa/assertions`, the class every other failed assertion throws. `MappedCheckError` extends it and keeps its message, so `instanceof EnsureError` and the reporters treat a mapped failure like any other, and the error carries the response status as `actual`.
- a7c662117: `.path({ ... })` refuses a value that would make a whole URL segment `.` or `..` (or `%2e` in either case), with AM4108, instead of sending a request that a URL resolves to a parent path. `jobs/{id}` is checked as `jobs` and `{id}`; `a.b`, `..a` and `v1.2` are still sent.
- b124a885e: The HTTP steps declare the table and the doc string they read, as suite-tree steps now must: `the headers are:`, `the query parameters are:`, `the request body is:`, `the response matches:`, `the response contains:`, and every mapped action and check. Each is optional, so a step that needs one and finds none still fails with its own `AM4505`. A doc string on the world is read as its `content` and `contentType`. Nothing changes for a feature.
- 5c55049a3: A request that gets no response now fails with `GET <URL> failed: <reason>` (for example `connect ECONNREFUSED`, `getaddrinfo ENOTFOUND host`, or `the request was aborted`) instead of `Failed to execute HTTP request`. `HTTPTransportError` exposes `method` and `url`, and keeps the original error as `cause`. Secrets are masked as elsewhere in the package, and a URL's userinfo is never shown.
- Updated dependencies [98dde2613]
- Updated dependencies [d30c3f7f4]
- Updated dependencies [6a931e738]
- Updated dependencies [18421bcad]
- Updated dependencies [5b1e84a01]
- Updated dependencies [c97b071b9]
- Updated dependencies [2400eb6a4]
- Updated dependencies [8c26bb0f5]
- Updated dependencies [805ddf77d]
- Updated dependencies [7b863ac9b]
- Updated dependencies [8782b3eba]
- Updated dependencies [ae0dfe1bb]
- Updated dependencies [8b7d92250]
- Updated dependencies [3fa9189a2]
- Updated dependencies [53f5350f6]
- Updated dependencies [f5f29a25b]
- Updated dependencies [d118451fe]
- Updated dependencies [4fe044d3b]
- Updated dependencies [d56664af4]
- Updated dependencies [834e85810]
- Updated dependencies [51411ed5f]
- Updated dependencies [05e97b012]
- Updated dependencies [84b0c3801]
- Updated dependencies [5faaab289]
- Updated dependencies [606deadc7]
- Updated dependencies [7e0398b88]
- Updated dependencies [a717edd15]
- Updated dependencies [4824843dd]
- Updated dependencies [51eddd9f1]
- Updated dependencies [348cccd34]
- Updated dependencies [e6b5f88c7]
- Updated dependencies [bce4f5bbe]
- Updated dependencies [a9d0fde20]
- Updated dependencies [9b341eb21]
- Updated dependencies [52ebafc0b]
- Updated dependencies [c5b0b06fe]
- Updated dependencies [72c70b867]
- Updated dependencies [1b016528f]
- Updated dependencies [9a4243fea]
- Updated dependencies [6eec473b8]
- Updated dependencies [8344526ba]
- Updated dependencies [933181947]
- Updated dependencies [46ffc2386]
- Updated dependencies [8b7d92250]
- Updated dependencies [01d1c0d5d]
- Updated dependencies [2e3f517a5]
- Updated dependencies [f4d60ecee]
- Updated dependencies [d7cdcd93c]
- Updated dependencies [bf773cb59]
- Updated dependencies [aac3390bd]
- Updated dependencies [96ff6832a]
- Updated dependencies [84d25521a]
- Updated dependencies [3e5950326]
- Updated dependencies [31af565a4]
- Updated dependencies [a0a842a63]
- Updated dependencies [62eb419f0]
- Updated dependencies [6dab5d9ba]
- Updated dependencies [9e97ffafa]
- Updated dependencies [8044e6ac5]
- Updated dependencies [7fbf2772e]
- Updated dependencies [424bd108a]
- Updated dependencies [b124a885e]
- Updated dependencies [2397a8d26]
- Updated dependencies [8c3da4753]
- Updated dependencies [09aae0fa0]
- Updated dependencies [62a17415d]
- Updated dependencies [e7ac67526]
  - @autometa/assertions@1.0.0-rc.7
  - @autometa/suite-tree@1.0.0-rc.0
  - @autometa/env@0.1.0-rc.0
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
