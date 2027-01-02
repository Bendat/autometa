# @autometa/http

## 3.0.0

### Minor Changes

- 0ca1fe204: Mapped HTTP steps:

  - An anchored pack, `defineHttpSteps(node, name, config)`, takes `clients`, and a new `http`: a client
    fixture's name, a client, or `(world) => client`, so a pack can reach a client your own class holds.
    `.with({ http })` takes the same on an anchored pack.
  - `.with(...)` on an anchored pack keeps the anchor's world in its type.
  - `storeAs` is optional: an action without it stores no response.
  - `clients` with a literal list now type-checks.
  - A failed `matches` or `contains` step diffs only what its placeholders did not accept, and is headed
    as a match instead of `toEqual`.

- 584027fe0: `@autometa/http/undici` (and `@autometa/autometa/http/undici`): `createUndiciTransport`, an `HTTPTransport` over
  undici's `request()` on keep-alive connections. It is the fetch transport with undici underneath, so redirects, masking,
  the ledger and transport errors behave the same, at about half the CPU a request. `undici` is an optional peer
  dependency.

### Patch Changes

- 0fa1bc2d5: Trimming trailing slashes from module group roots and ledger paths, and trailing newlines from a report's log
  entries, now takes linear time.
- a927bf181: A parameter type takes an optional `resolve(value, world)`: it is given what the transformer returned and the scenario's
  world, and its result is the step's argument. The transformer is still given the captured text only.

  - `resolve` runs with the step, within its timeout, and is not called once the step has ended. The fixtures it reads
    are ready for it: in step text, in a declared table's column and in a mapped HTTP step's table.
  - A step's `step.started` event carries the captured text for such an argument, and `step.completed` the resolved
    value.
  - `autometa verify` runs the transformer and leaves the step for the run, without calling `resolve`.
  - A transformer or `resolve` that throws has the parameter type's name in front of its message.
  - An asynchronous transformer's value reaches the handler and a mapped HTTP step table, as its type says. It used to
    arrive as a promise.

- 8a67a03c8: Peer dependencies on `@autometa/env` and `@autometa/openapi` are caret ranges (`^1.0.0`, not an exact
  version), so a minor release of either no longer forces a major release of the packages that peer on
  them, and a project can take a newer minor of either side.
- ef52d3a64: Performance mode: a fixture can have the scope `vu`, one instance for each virtual user of a load. It is built on the
  user's first read, kept for the user's iterations and torn down when the load ends or is stopped, so a user signs in
  once. A build that fails is tried again in the user's next iteration. Each worker and each load group has its own
  users, and the smoke gate is a user of its own. On every other run there is one user per process, and `vu` behaves as
  `worker`.

  - A `vu` fixture reads fixtures of `run`, `worker` and `vu` scope. A `worker`, `run` or `feature` fixture cannot read
    it (AM2513). `unique` on a `vu` fixture's world gives each user names of its own.
  - A step definition can say it is a load's set-up with `{ perf: "setup" }`. In a load the step still runs in every
    iteration and its failures count, but it is listed quietly under its scenario and its HTTP calls are not tabled as
    operations. Every other step, a `Given` included, is timed. Ordinary runs ignore the option, and any other value is
    refused when the step is registered (AM2502).
  - An HTTP client of a `vu` fixture that is used after its user has ended says so. During a load, the fetch and undici
    transports check each redirect hop against the load's targets before following it; nothing changes without a load.

- Updated dependencies [4c055bf79]
- Updated dependencies [457697bf1]
- Updated dependencies [a927bf181]
- Updated dependencies [ef52d3a64]
- Updated dependencies [51892816c]
- Updated dependencies [7a6bde9db]
  - @autometa/suite-tree@1.1.0
  - @autometa/assertions@1.1.0

## 2.0.1

### Patch Changes

- Updated dependencies [aeae55d5c]
- Updated dependencies [6b275fbba]
  - @autometa/assertions@1.0.1
  - @autometa/suite-tree@1.0.1

## 2.0.0

### Major Changes

- 15e4d84f5: refactor(errors)!: the HTTP errors extend `DiagnosticError` (D-115). A failed expectation is a failure, so it has no code (AM4103 is retired)

  Breaking:

  - `HTTPBuilderError` (AM4101 to AM4109) extends `DiagnosticError`. Its message and code are unchanged; `detail` is the text after the code, and `docs` is its section in the error-code reference.
  - `HttpStepsError` (AM4501 and the others of `@autometa/http/steps`) extends `DiagnosticError`. The message is `AM4501: src/packs/orders.http-steps.ts:9: text` where it was `AM4501 src/packs/orders.http-steps.ts:9: text`. `detail` is the text after the code, with the location, and `location` is unchanged.
  - `IntrospectionRefusal` (AM1108) extends `DiagnosticError`: its message is `AM1108: ...` where it was the bare text, and its `name` is `IntrospectionRefusal` where it was `IntrospectionGuardError`.
  - `HTTPStatusError`, which `res.expect(...)` throws, is a failure: it has no `code`, and its message starts with the method and the URL (`GET https://... responded 404 (Not Found); expected 200.`) where it began `AM4103: `. `AM4103` is no longer emitted and its section is retired.
  - `HTTPError`'s `name` is the string `"HTTPError"`, not the constructor's name, which the ES build renames.

- 10efd1bcd: The axios transport is no longer shipped. `createAxiosTransport` and the `AxiosLike`, `AxiosRequestConfigLike` and `AxiosResponseLike` types are removed from `@autometa/http`, and so from the `@autometa/autometa/http` mirror. The fetch transport is the only one that ships, and `@autometa/http` no longer depends on axios for anything it ships. The axios transport is a recipe: its code is in the HTTP client reference under Transports, to copy into a project that wants an existing axios instance or Node stream semantics.

  Breaking: an `import { createAxiosTransport } from "@autometa/http"` (or from `@autometa/autometa`) no longer compiles. Copy the recipe into the project, import it from there, and pass the same axios instance as before.

- c6ea7e490: A response body is read by its `Content-Type`, as the web does (D-163), and never by trying JSON first. A JSON type (`application/json` and any `+json` type, such as `application/problem+json`) is parsed. `text/*` and XML (`application/xml`, any `+xml` type) are a string, decoded by the `charset` parameter (`latin1`, `iso-8859-1` and the other labels the runtime knows; UTF-8 when there is none). Any other type (`image/png`, `application/pdf`, `application/octet-stream`) is a `Uint8Array`. A `204`, `205` or `304`, a response to `HEAD` and an empty body are `undefined`. A response with no `Content-Type` is a string when its bytes are valid UTF-8 and bytes when they are not, and is never taken for JSON, so a server that omits the header does not get its `"123"` turned into a number. Before, a text `123` became the number `123`, an HTML `502` page threw a JSON parse error, and a binary body became a garbled string.

  Breaking: `allowPlainText(...)` and `sharedAllowPlainText(...)` are removed, with the `allowPlainText` of `MetaConfig` and of `SchemaConfig`. A text response is always readable, so delete the call. A body that says it is JSON and is not fails, on a success status (2xx), with the new `AM4110`, which shows the status, the content type and the start of the body (500 characters, with `.secret()` values masked), as `HTTPBodyError` with `status`, `contentType` and `excerpt`. On any other status the body stays text (decoded by its charset) and the status handling runs on it, so a proxy's HTML `502` that kept `application/json` is a `502`: refused by `throwOnServerError`, retried by the default 5xx rule, with the page in `response.data`. A text body whose `charset` the runtime cannot decode fails with the new `AM4111`. `transformResponse` is now `transformResponse(data, { status, method, headers, parseAs })`, where it was `transformResponse(allowPlainText, data)`.

  Add `.parseAs("json" | "text" | "bytes")` and `.sharedParseAs(kind)`, the explicit override for a server that sends the wrong type: the request reads its body as that kind whatever the `Content-Type` says, and never guesses. `.parseAs(null)` goes back to reading by the type. A JSON body sent as `text/plain` is now `.parseAs("json")`, not a silent parse.

  The fetch transport reads the body as bytes (`arrayBuffer()`, with `text()` as the fallback for a response that has none), so an image is not garbled and a `latin1` page is decoded as `latin1`. A transport of your own may still hand over a decoded string or an object it parsed itself: a string is taken as the text, and an object as the parsed body. The axios recipe in the reference asks axios for bytes (`responseType: "arraybuffer"`), because axios otherwise parses JSON itself and turns a text `123` into a number; copy the new recipe.

  A typed response keeps its types. A schema that fails on a body that is not JSON now says what arrived (`text (text/html)`, `3 bytes of image/png`) and how to read it, in `HTTPSchemaValidationError`, where it said only that validation failed. The HTTP steps (`the response matches:` and `contains:`, and the mapped `matches` and `contains`) fail with the same words when a JSON payload meets text or bytes, instead of a diff of a string against an object. A failure and the `capture` rendering show a binary response body as its size and type (`3 bytes of image/png`), never as text.

  `@autometa/autometa` re-exports `@autometa/http`, so its surface changes with it: `HTTPBodyError`, `BodyKind`, `ContentType` and `ResponseBodyContext` are new exports, and `transformResponse` has the new signature.

- 976247563: A request to another origin (scheme, host or port) than the client's base URL no longer carries the client's
  credentials: the `authorization`, `proxy-authorization`, `cookie`, `x-api-key` and `api-key` headers, token and
  signed-URL query parameters, and anything a `mask` names, whether the client, a plugin or an `onSend` hook added them.
  Plugins and every other setting are kept, so deriving a client for another host or a signed URL is safe.

  To migrate, where a suite points a client at a second service that takes the same credential, add
  `keepCredentials: true` (on `HTTP.create`, `with` or `httpClient`, `.keepCredentials()`, or one request's options), or
  give that service's headers together with its `baseUrl`.

- fc546dd78: **Breaking:** a key that a mapping does not take is refused when the mapping loads, and tier 1's pack exposes only its response.

  A key that `defineHttpSteps` or `httpSteps.with(...)` did not take was ignored: `suceeds: 201` ran the action with the default status and passed. It is now refused with `AM4501`, which names the nearest key and the keys the object takes, in a mapping's config, an action, a check, a table, `pack.with(...)` and `httpSteps.with(...)`. An action with `call` also refuses the request keys (`path`, `query`, `headers`, `withoutHeaders`, `body`, `returns`), since a call makes no request; a `steps` key is refused, as the mapping has no composite step.

  `httpSteps.state` exposes `response` only. The types `RequestDraft` and `SavedResponseRecord` are no longer exported from `@autometa/http/steps`, and `httpSteps.state.draft` and `httpSteps.state.saved` are gone from the types.

  The one-line fix: remove the ignored key, or correct its spelling to the one the message suggests (`suceeds` to `succeeds`). A hand-written step that read `httpSteps.state.saved` reads the saved response by its phrase through `And I save the response as` and the templates instead.

  `@autometa/suite-tree`: `@autometa/suite-tree/internal` exports the wording of the unknown-key refusal (`nearestKey`, `joinList`), so `@autometa/http` words its AM4501 the same way. Nothing public changes.

- 9e0a2ed72: A request made in a `Given` is setup and must succeed. A mapped action reached through `Given`, or an `And` or `But`
  after one, now fails at its own step, with the exchange, when the answer is outside its `succeeds` statuses (`2xx` by
  default). It used to store the response and go on. Say `mustSucceed: false` on an action whose setup is expected to be
  refused; `mustSucceed: true` holds a `When` to the same rule. The technical steps add
  `Given {METHOD} {word} succeeded` for the eight methods. Needs the `step.type` of this release's `@autometa/suite-tree`.
- 28c6f7ae8: `httpClient()` brings the HTTP matchers and `ensure.http.last(...)` to the node that declares it and every node below, so a step asserts on a response with `ensure(res).toHaveStatus(202)`, `toHaveHeader`, `toBeCacheable` and `toHaveCorrelationId` and writes nothing to register them. They are `defineMatcher` values: `.not`, `is`, soft nodes, `ensure.all` and `eventually` come from the engine. `httpMatchers` (and the type `HttpMatchers`) are exported from `@autometa/http/runner` and `@autometa/autometa`, for a tree that has no `httpClient()` and opts in with `assertions: { matchers: { ...httpMatchers } }` (such a tree has no `ensure.http`, which needs the ledger). `httpClient()` is now typed `BringingFixtureDef`, and `HttpBrings` names what it brings.

  `toHaveStatus` narrows: on a hard, positive chain, a status, a class or a list of them narrows a response union typed by `.returns({ ... })`, as `res.expect(...)` does, so `ensure(res).toHaveStatus(202).value.data` is the 202 body. `ensure.http.last(...)` is read both ways (`ensure.not.http` too), so its chain is a `FacetChain` and proves nothing about the reply.

  `toHaveStatus` takes the grammar of `res.expect(...)`, through the same parser: a status, a class, a reason name, a comparison, or a list of these, any of which will do. **A list of two numbers means "either" here**: `toHaveStatus([200, 299])` is a 200 or a 299, where `ensureHttp(res).toHaveStatus([200, 299])` read it as the range. Write `"2xx"` or `">=200"` for a range. A bad expectation fails with AM4104, which now names the call that was given it (`toHaveStatus(...) was given ...`).

  A failed HTTP matcher shows the status, the header's value or the parsed `Cache-Control` directives after `Received:`, and never the response, which holds its request and its headers. `@autometa/http` exports the checks behind the matchers (`httpChecks`, `HttpCheckVerdict`), pure functions with no suite-tree import; `NarrowByStatus` and `StatusNarrowing` are exported from `/runner` for package authors.

  `ensureHttp`, `httpAssertionsPlugin` and their types are removed in the same release, with no alias (see the changeset `remove-ensure-http`); `ensure.http(res)` is gone too. A matcher of your own can also clash: a node with `httpClient()` that declares a matcher of its own named `toHaveStatus`, `toHaveHeader`, `toBeCacheable` or `toHaveCorrelationId` (a different value from `httpMatchers`' own) now fails with AM2502, as does one below it. Rename it, or drop it if it was `httpMatchers`' own.

- 5c7b69c54: The outcome steps in `@autometa/http/steps` now check that a status agrees with its verb. `my {string} request succeeded with` a status of 400 or above, and `my {string} request failed with` a status below 400, fail with `AM4506` when the step runs, whatever the service answered. A redirect (3xx) is a success. A class is judged by its class, so `succeeded with "4xx"` is refused and `failed with "4xx"` is accepted. Documents the six outcome steps in one pack, the verb rule, `keyword`, `query`, `headers`, `withoutHeaders`, `returns` and `operation:` in the mapped steps guide, and a "Coming from Karate" section.

  **Breaking change in `@autometa/http` (`AM4506`).** Before this change the verb was ignored when a status was given: `my "Place Order" request succeeded with "Conflict"` passed on a 409. It now fails with `AM4506`, and the message names the verb that fits. Fix the step, for example to `my "Place Order" request failed with "Conflict"`. No outcome step is removed: `httpOutcomeSteps` keeps all six.

- 606deadc7: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.
- 9b68b80e0: Remove the old HTTP assertion API, with no alias and no deprecation. The HTTP matchers are now `defineMatcher` values that `httpClient()` brings (see `http-matchers-brought`), so these have no caller left:

  - `ensureHttp(response, options)`, and its chain type `HttpEnsureChain`. Use `ensure(response).toHaveStatus(...)`, `toHaveHeader`, `toBeCacheable` and `toHaveCorrelationId` on a node with `httpClient()`, or with `...httpMatchers` in its `assertions.matchers`.
  - `ensureHttp(res, { negated: true })` and `ensure.not.http(res)`: use `ensure(res).not`.
  - `ensure.http(res)`, and `httpAssertionsPlugin()` with its facet type `HttpAssertionsFacet`: `ensure(res)` needs no plugin to register.
  - `StatusExpectation`: use `ExpectedStatus`. The expectation is the grammar of `res.expect(...)`, so the range `[200, 299]` is now "either of these two statuses"; write `"2xx"` or `">=200"` for a range, and a comparison or a class in place of `{ min, max }` or a predicate.
  - `fromHttpResponse(res)` and `fromFetchResponse(res, data)`: pass the response itself. `HttpResponseLike` takes an `HTTPResponse`, a fetch `Response` or an axios response.

  `ensure.http.last(filter)` is unchanged, on a node with `httpClient()`. `lastHttpResponse`, `HttpExchangeFilter`, `scenarioExchanges`, `HttpResponseLike`, `HeaderExpectation`, `CacheControlExpectation` and `ExpectedStatus` stay. The migration guide has the table of rows, in its section on HTTP assertions.

- 7947b8a49: A `run` fixture's value is data (D-155). It is made once for the whole run and handed to everything that reads it, in every worker, so it holds strings, numbers, booleans, `bigint`, `null`, `undefined`, `Date`, `Uint8Array`, arrays and plain objects, and nothing else. What a copy to a worker would drop or change is refused too, with one worker as with several: a non-enumerable property, a `Proxy`, bytes that are not extensible, and bytes that do not own their whole buffer. Every `Date` in the value is frozen. When the factory finishes, one walk over the value refuses the first member that is not data, with the new error `AM2535`, which names the path (`cafe.client is a CafeClient (a class instance)`) and says to share the data and build the live object in a `worker` fixture. A run fixture that fails the check fails every read, and what its factory opened with `cleanup.add` is still closed. The value that passes is deeply frozen: a write to it throws JavaScript's own `TypeError`.

  **Breaking.** A `run` fixture that returns a client, a connection, a `Map` or anything else with a prototype of its own now fails with `AM2535`. Return what a worker needs to build it (an address, a token, ids) and build it in a `{ scope: "worker" }` fixture from the run fixture's value: `client: fixture(({ app }) => new CafeClient(app.cafe.url), { scope: "worker" })`. What only the run's teardown needs stays in the factory and ends with `cleanup.add(...)`.

  `fixture`, `override` and `packageFixture` with `scope: "run"` check the factory's result with the new type `RunData<T>` (exported from `@autometa/suite-tree` and `@autometa/autometa`): a function member, a class with methods, a `Map`, a `Set`, a promise or a symbol in the value is a compile error at the factory, and the value is read-only wherever it is read. The general signatures of the three take `Exclude<Scope, "run">`, exported as `NotRunScope`, so a `scope` held in a variable of the type `Scope` no longer fits them: write `"run"` where it is meant. A class with fields and no methods looks like a plain object to the compiler, so only the run-time check catches it.

  `@autometa/http`: `httpClient(options, { scope })` no longer takes `scope: "run"` in its types: a client is a live object, so it cannot be a run fixture's value. Use `worker`, or build the client in a `worker` fixture from run data.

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

- 201ccf8f0: Every `ensure` assertion is now recorded on the step or hook it ran in, and the report lists a step's assertions in order:
  a quiet count on a step that passed, open rows on one that did not. A passing record holds the matcher, label, place and
  expected text, never the value checked beyond the `compared` summary; a failing one holds the redacted diff. The built-in
  HTTP body, attribute and header steps record their assertions without values.

  The built-in HTTP status steps record their check ("status is 201").

  The stack of a failed matcher now starts at the line that called it, without the matcher's own frames;
  `AUTOMETA_STACK=full` keeps them.

- 8c3da4753: `httpClient(options | (world) => options)` from the new `@autometa/http/runner` entry point is the HTTP client as a package fixture of the suite tree: `http` at the top of the world, one client per scenario unless a scope is given. Base URL and headers come from the typed `env`. Every call through it, and through any client derived from it, is recorded in the exchange ledger (`scenarioExchanges()` lists the calls in the order they were made) and cancelled when the fixture's scope ends, after the scope's cleanups have run, so a cleanup can still call the client. `capture: true` also attaches a rendering of each exchange, and the request and response an `HTTPError` holds, with `.secret()` env values masked: in headers, URLs (written, URL-encoded or form-encoded) and bodies (masked before they are cut, bytes shown as text), and in the credentials of a Basic `Authorization` header.

  `HTTP.create` and the new `client.with({ baseUrl, headers, timeout, retry, spec, signal, transport })` take the same settings, `withoutHeader(name)` drops an inherited header, and a header whose value is `undefined` is skipped. Header names are now case-insensitive when they are set, replaced or removed (`Api-Key` replaces an inherited `api-key`, and so does a per-call `headers` value). An abort of the client's or the call's signal during a retry's backoff (or while its `delay` or `retryOn` callback is pending) ends the wait and rejects at once.

  **A change to `use()`, for existing users.** `use(plugin)` now registers the plugin on the client it is called on and on clients derived from it afterwards. It no longer reaches a client derived from it before the call, and a `use()` on a derived client no longer reaches the client it was derived from or its siblings (before, every client in a family shared one plugin list). Migrate by calling `use()` before deriving (`HTTP.create(...).use(plugin).route("orders")`), or by calling it on the derived client; `HTTP.create({ plugins })` and `HTTP.registerSharedPlugin` are unchanged. The reference shows a before and after. Axios and fetch transports merge a per-call `headers` option case-insensitively. The built `@autometa/http/runner` shares one copy of `HTTP` and of the error classes with `@autometa/http`. `@autometa/suite-tree` and `@autometa/env` are optional peer dependencies, needed only by `@autometa/http/runner`; the main entry imports neither.

- 84c7df10f: `parseAs` is a setting on the client: `HTTP.create({ parseAs })`, `http.with({ parseAs })` and the `httpClient(...)` fixture options take `"json" | "text" | "bytes"` (or `null` to clear one the client inherited). It is the same setting as `sharedParseAs(kind)`: every request made from the client, and from a client derived from it, reads its body as that kind whatever its `Content-Type` says, and a request's own `.parseAs(...)` still wins. A server that sends JSON as `text/plain` is now declared once, where the client is made, instead of in a Before hook.
- 6748714df: A message sent or read through an envelope is shown decoded, and masked inside the envelope.

  - A failed HTTP step and the `capture` attachment show `message (pubsub-push): …` and its attributes before the wire
    body. A check that reads a message in a response shows that one too.
  - Declared secrets and masked fields are masked inside an envelope's data and attributes: in failures, the `capture`
    attachment and the request and response an `HTTPError` holds. A wire body that cannot be written without the value is
    withheld. What is sent and received is unchanged.
  - Base64 under a `data` or `data_base64` member of any recorded body is masked inside and encoded again when it holds
    something to mask.
  - `.message(...)` reads the payload and attributes when the request is sent, as `.data(...)` reads its object, for
    every envelope: a change made to them before the send is now part of a Pub/Sub push too. `request.message` is a
    copy of exactly what was sent, not the object you passed.

- 3011f3c48: HTTP steps send and check "the message" inside an envelope (Pub/Sub push, CloudEvents, your own).

  - Technical steps: `httpSteps.with({ envelope })`, then `Given the message is:`, `the message is the file {string}`
    (and `... with:`), `the message attributes are:`, and `Then the message at {string} matches:` / `contains:`,
    `the response message matches:` / `contains:`, `the message attributes at {string} contain:`. Without an envelope they
    fail with `AM4508`.
  - Mapped steps: `envelope` on the config or an action, `message` and `attributes` beside `body`, and `message: true` or
    `{ at }` on a check, with `ctx.message` in `check`.

  The new step texts are part of `httpSteps`, so a step of your own with the same text is now ambiguous with it.

- 453a5449e: Envelopes: send and read the layers of a message delivered over HTTP. `@autometa/http/envelopes` (and `@autometa/autometa/http/envelopes`) exports `defineEnvelope`, `nest`, `pubsubPush`, `cloudEvents.structured`, `cloudEvents.binary`, `debezium` and `EnvelopeError`. An envelope is a name with `wrap(message)`, which gives the body and headers of one layer, and `unwrap(delivery)`, which reads them back. `nest(outer, inner)` composes two: `nest(pubsubPush({ subscription }), debezium())` is a Debezium change event inside a Pub/Sub push, and a binary CloudEvent around a Pub/Sub push is what Eventarc delivers.

  `HTTP.message(envelope, message)` derives a client that sends the message as the envelope writes it, and keeps the readable message on the request as `request.message`.

  `unwrap` also gives what a layer carries besides the payload in `context` (a CloudEvent's `type`, `source` and `subject`, a Pub/Sub message's `subscription`), and `wrap` reads it, so one message can set its event type.

  An `unwrap` of a delivery that is not the envelope's shape, and a `wrap` of a message the envelope cannot carry, fail with the new `AM4509`, which names the envelope, what it expected and what it found. Adds the how-to "Test an event consumer", the envelopes API reference and a section in the HTTP client reference.

- 1f406f786: Add the HTTP exchange ledger: `ledgerPlugin()` records each call of a client as one `application/vnd.autometa.http-exchange+json` attachment on the step or hook that made it (method, template, status, duration, attempts, the names of the query parameters and headers, the step (the attachment itself links to its test step, test case and pickle); never a header, query or body value), and `scenarioExchanges()` returns the records of the scenario running now. The record also lists `fields`: the paths and JSON types of a JSON response body (never values; maps whose keys may be data collapse to `path.*`; capped at 8 levels and 200 paths with `fieldsTruncated`), taken when the response arrives and before any hook or validator reads it. A retried call is one record whose `attempts` counts the tries. Outside an Autometa run the plugin does nothing and the client behaves as before.

  Plugin callbacks now receive `exchange` (`{ key, attempt }`): the same `key` for every attempt of one call and a 1-based attempt number. A plugin can add `onParsed`, called for each attempt right after its body is parsed and before `onReceive` hooks and schema validation. A plugin can also add `onSettled`, called once when the call is over (after the last attempt, with the response when one arrived and the error when the call failed), so it can record a call as a whole: `onResponse` and `onError` also fire for attempts that are retried, and a response can be followed by a retry when a later plugin throws. `HTTPRequest` gains an optional `template` (the path template the request was built from; nothing sets it yet, a plugin can).

  Add `HTTP_EXCHANGE_STRICT_SCHEMA`: the record's JSON Schema with `additionalProperties: false` on every object, which this package's own tests validate with so that an undeclared field (a header value, a URL) fails. `HTTP_EXCHANGE_SCHEMA` stays tolerant of unknown fields, for readers.

- 5b804345e: Define the HTTP exchange record that the ledger will write (OpenAPI design 7.1): `HttpExchangeRecord` (`version: 1`, like every Autometa record), its JSON Schema `HTTP_EXCHANGE_SCHEMA`, the `HTTP_EXCHANGE_MEDIA_TYPE` (`application/vnd.autometa.http-exchange+json`) and `httpExchangeAttachment(record)`. A record holds the method, the path template when the request had one, the status, the duration, the attempts, the names of the query parameters and headers sent, and the step it was made in (the attachment itself links to the test step, test case and pickle). It never holds a header or body value. Nothing writes the record yet.
- a0c588380: A `#(...)` placeholder can call a function: `#(base64(json(change)))`. Calls nest, take paths, numbers and single-quoted text (`\'` for a quote), and can be followed by a path (`#(parseJson(decodeBase64(pushed.data)).after.id)`). There are no operators and no code. The built-ins are `json`, `parseJson`, `base64`, `base64url`, `decodeBase64`, `urlencode`, `gzip` and `file('name')`, which reads a payload file the way `Given the request body is the file` does. A pack declares its own with a `functions` option, on `httpSteps.with(...)` and on `defineHttpSteps(...)`; a built-in name, or a value that is not a function, is `AM4501`. A text that a function makes from a secret is masked in the ledger, the failure output and the report. An unknown function, a call that is never closed, and any other placeholder that cannot be read are `AM4502`, with the nearest function name; a function that throws, or makes bytes where text is wanted, is the new `AM4510`. Documents functions on the technical and mapped steps pages.

  **Behaviour change in `@autometa/http`.** Before, a placeholder that held a `(` before its `)` was sent as literal text, and so was a `#(` with no `)`. `#(base64(x))` is now a call, and a `#(` that cannot be read is `AM4502`; write `\#(` for text that holds a literal `#(`. A request body that is text or bytes (a string, or the bytes of `gzip`) is now sent as it is, with no JSON encoding and no `content-type` of its own, in the technical steps and in a mapped action's `body`; an object is still sent as JSON.

- 98dde2613: `HTTP.poll` now runs on the retry core it shares with `ensure.eventually` (`pollUntil` from `@autometa/assertions`). Its options, errors and timing are unchanged, and `timeout` and `interval` also accept strings such as `'500ms'`, `'30s'` and `'2m'` (type `Duration`).
- 915b66fb5: Add `HTTP.poll({ until, interval, timeout | attempts })` to re-send a request until a predicate on the response passes, throwing `HTTPPollTimeoutError` (with the last response attached) when the budget is exhausted. Add an optional `backoff` (`"fixed" | "linear" | "exponential"`) to `retry(...)`; the default remains linear, so existing behaviour is unchanged.
- 86550968d: The HTTP `QUERY` method (the safe, idempotent method that carries a request body) is supported. `@autometa/http` adds `"QUERY"` to `HTTPMethod` and a `.query()` verb with the typing, schemas, hooks, retries, ledger records and failure output of the other verbs; the technical steps accept `When I QUERY /path` with the request body steps, and mapped steps accept `request: "QUERY /path"`. `@autometa/openapi` reads OpenAPI 3.2 documents and their `query` operations: they are matched by method and path, generated, and counted by `autometa coverage openapi`. OpenAPI 3.0 and 3.1 specs are read as before, and versions after 3.2 still stop with `AM4403`.
- 366cd9f79: Add `.raw(body)`, which sends exactly the bytes it is given: a string, an `ArrayBuffer`, a typed array or a `Buffer`, with no JSON encoding and no content type of its own (an explicit `.header("content-type", ...)` says what the bytes are), on the fetch and the axios transport alike. It is for sending a malformed or hand-built payload on purpose. An object is refused with AM4106, which points to `.data(...)`. Add `ensure.http.last({ method, path, operationId })` to the HTTP assertions facet, and `lastHttpResponse(filter)` as the plain query behind it: the response of the last call the running scenario made that matches the filter, matched on the method (any case), the route template or the requested path, and the operation id. The ledger keeps the response and the requested path in memory, per scenario, and writes neither into the report. A filter that is empty, matches nothing, or matches a call that got no response fails with AM4107, listing the scenario's exchanges by method, template and status, with any URL masked like the one in an `HTTPStatusError`. Putting `ensure.http` on the suite tree's `ensure` is a separate change.
- 08bc1c0aa: feat(http): record redirect hops and mask by name. The fetch transport now follows redirects itself (at most 10, as fetch does for the method, the body and the credential headers a hop to another origin drops), records each hop on `response.redirects` and in the ledger's record, and shows hops in failed checks, the `capture` attachment and the report ("2 redirects", collapsed). `redirects: "manual"` (on the client, `.redirects("manual")` or one request) returns the 3xx as the response. A chain of more than 10 redirects, or a `Location` that cannot be followed, is `AM4113`.

  `mask` on the HTTP client (and `reporting.mask` in the config) masks headers, query parameters and JSON field paths by name wherever an exchange is recorded: `mask: { headers, query, fields }`, with `*` and `**` in field paths (`**.password`). The signed-URL query parameters (`X-Goog-Signature`, `X-Amz-Signature`, `sig` and the other cloud ones) are masked without being asked. Scopes: the config, then the client, then a rule with `where` (an operationId or `"METHOD /path/{param}"`), then one request's own `mask`; the most specific wins, and `reveal` shows a name a wider scope masks (the config takes none: `AM4115`; the report marks the value "shown by rule"). A declared secret is never revealed. An option that is not valid is `AM4114`.

- 15f6f1e5c: Add `res.expect(...)`, a hard precondition on a response's status. It takes a status (`202`), a status class (`"2xx"`), a reason name (`"Created"`), a comparison (`"<500"`) or a list of these, returns the response when the status matches, and otherwise throws an `HTTPStatusError` (AM4103) with the method, URL and status (masked like the request it holds) and the exchange attached. A status, a class or a list narrows `res.status` and `res.data` on a request typed by `.returns({ ... })`. A response with the wrong status still resolves, so a step that never checks it passes; `.expect` is how it checks. An expectation that is not one fails with AM4104. The HTTP error classes move to their own module and are re-exported unchanged.
- d6408eab9: Add `.returns({ 200: Schema, "4xx": Problem })` to the request builder: it validates each response against the schema for its status (or its status class) and types the result as a union discriminated by `status`, so `res.status === 202` narrows `res.data`. A status-class schema accepts an empty body. Add `.returns<T>()`, the one visible cast, which validates nothing. A request without `.returns` still resolves with `HTTPResponse<unknown>`. `HTTPResponse` gains a second type parameter for its status, defaulting to `StatusCode`, so existing `HTTPResponse<Body>` annotations compile unchanged.

  Deprecated, and still working: the generic on the verbs, `fetchWith` and `poll` (`get<MenuReply>()`), which was a cast, and `.schema(...)`, which `.returns` replaces. `.poll({ until })` now receives the typed response.

- fdcdb4c57: Add `.path({ ... })` for route templates written with `{placeholders}`, as OpenAPI writes them: `http.route("v1/jobs/{jobId}").path({ jobId })`. The values are percent-encoded into the URL, and the request takes the route as its template, which the ledger records. The compiler checks the keys against the route and refuses the verb until every placeholder has a value; a route built at run time fails with AM4101 or AM4102 instead. `.route(...)` segments written with `{braces}` that `.path` never fills now fail at send with AM4101 rather than going out with the braces in the URL.
- a7cb693f1: An HTTP client takes its OpenAPI spec by name. `httpClient({ baseUrl, spec: "cafe" })`, `HTTP.create({ spec: "cafe" })`, `http.withSpec("cafe")` and the `spec` and `specs` of `defineHttpSteps` accept the name the config gives the spec in `openapi.specs`, in place of a spec object. The file is read relative to the project's folder, with the `validate` setting the config gives it, once per process, when the client makes its first call (`await http.resolveSpec()` reads it sooner; `http.getSpecName()` returns the name). A call counts toward the spec's coverage exactly as with a spec object, because both hash the file the same way. A spec object still works.

  A name the config does not have is the new `AM4112`, which lists the specs the config does have and the nearest name; a config with no `openapi.specs` gives the same code with a hint. The name is a plain string for now: generated spec-name types are a later idea. `@autometa/http` reads `@autometa/openapi` for this as an optional peer, so a project that never names a spec loads nothing new.

  `@autometa/openapi` exports `selectConfiguredSpecs` and `loadConfiguredSpec`, the resolution of `openapi.specs` that `autometa coverage openapi`, `autometa generate openapi` and the client now share, with the same messages as before. It no longer lists `@autometa/http` as a dev dependency. `@autometa/project` records the config's `openapi.specs` with the project's folder (`recordProjectRoot(root, specs)`) on every host, before the step files load.

  The shared state `@autometa/project/root` is now at version 2, because it carries `openapi.specs`. Its owner and its readers (`@autometa/http`, `@autometa/playwright-executor`) move together: a process that holds a copy of an older release fails with AM1021 instead of reading a config with no specs.

- a053b01e1: An inline `body` function in a `defineHttpSteps` action is now typed from the anchor's world: `body: ({ args, app }) => ...` gets `args` and `app` without an annotation, as `call`, `path`, `query` and `headers` already did, and a wrong property on `app` is an error. `ActionDef.body` was `unknown | ((ctx) => unknown)`, which TypeScript reduces to `unknown`, so no parameter type reached the function. It is now `BodyTemplate | ((ctx) => unknown)`, where `BodyTemplate` (exported) is a string, number, boolean, `null`, array or object.
- 5b29db86f: In a check, an untagged doc string that is valid JSON is now read as JSON, unless the response body is text (a string from a `text/*` or XML response, D-163): then it is compared as text, so a `text/plain` body `true` still matches an untagged `true`. `Then the response matches:` and `Then the response contains:` (and a mapped check's `#(docString)`) used to compare `true` with the text `true`, so a body that is a boolean, a number or `null` needed `"""json`. Now `true`, `false`, `null`, a number, a quoted string, an object and an array each mean their value with no tag. Text that is not valid JSON is still text, a doc string tagged with another media type (`"""text`) is still text, and a doc string that opens with `{` or `[` still has to be valid JSON. When a doc string read as text fails against a JSON body, the failure now says so and says to tag it `json`; when one read as JSON fails against a text body, it says the body is text and says to tag the doc string `text` or write a JSON string in quotes.

  Request bodies are unchanged: `Given the request body is:` sends an untagged `true` as the text `true`. A feature that tagged a scalar doc string `json` to check a JSON response needs no change and can drop the tag. A feature that checked a text response with an untagged doc string needs no change.

- 8a036353b: Add the Tier 1 technical HTTP step pack (`httpSteps`) and `.with({ http, space, payloadDir, schemas, fields, responsePhrase, name })` on `@autometa/http/steps`, providing Karate-style request draft steps, file payloads (`Given the request body is the file {string}`), saved response chaining (`#(saved.data.field)`), and fuzzy matcher / status / header assertions with pack-private response slot isolation.
- 05e97b012: Add the `@autometa/http/steps` shared engine and Tier 2 mapped business steps (`defineHttpSteps`, `httpOutcomeSteps`, `statusCodeParam`, `HttpStepsError`), D-37 fuzzy and property-aware `is.*` matchers (`ignored`, `present`, `absent`, `optional`, `nullable`, `arrayOf`, `schema`, `toBeUUID`, `toBeEmail`, `toBeURL`, `toBeJSON` and `is.not.*`), internal seam `@autometa/suite-tree/internal`, soft failure and fixture resolution helpers on the internal step context, and Standard Schema v1 / OpenAPI spec helpers (`HTTP.getSpec()`, `HTTP.template()`) on `@autometa/http`.

  **Breaking change in `@autometa/suite-tree` (`AM2529`).** Every `response(phrase)` slot in one node chain (across nodes and attached step packs) must now have a unique phrase, even when `@autometa/http/steps` or `httpOutcomeSteps` is not attached. Existing suites that reuse the same `response("Order")` phrase on two differently named slots (`created: response("Order")`, `lookedUp: response("Order")`) now throw `AM2529` at declaration time: give each distinct slot its own phrase (`"Create Order"` vs `"Look Up Order"`). Redeclaring the same slot name with the same phrase on a descendant node, or re-attaching the same pack instance on a descendant, remains valid.

- 1bd3dbe54: feat(http): add response transform helper

  - New `HTTP.transform(...)` helper to project a response into another shape.
  - Transformer runs after parsing and schema validation.
  - Useful for mapping to domain models while keeping return type inference.

- 0c7157b45: Attach an OpenAPI spec to an HTTP client and name the operation of each ledger record. `HTTP.create({ spec })` and `http.withSpec(spec)` give a client a spec (derived clients inherit it), and the ledger fills `spec`, `specHash`, `template`, `operationId` and `match` (`matched`, or `undocumented` when the spec has no such operation) in each exchange record, plus `ambiguous: true` when the match needed the tie-break between templates. A record still never holds the path that was requested, only the spec's template. Plugins see the spec as `exchange.spec`. `@autometa/http` takes any `HttpSpec` (`name`, `hash`, `match(method, path)`); it does not depend on `@autometa/openapi`.

  `@autometa/openapi`: a spec handle (`loadSpec`, `createSpec`) gains `match(method, path)`, and `createMatcher(operations, servers)` is exported. It matches a method and a path relative to the client's base URL: concrete paths first, then the template with the fewest parameter segments, then the longest literal prefix; the first `servers` path prefix is stripped; a query string is ignored.

- 8ee6e82c2: `#null` and `#notpresent` work as the whole value of any field of a request: `#null` is sent as `null`, and `#notpresent` leaves the field out of an object, or the element out of an array. `\#null` and `\#notpresent` are those words as text, and `#fff` or `#nullable` are text like any other. They are read in a JSON doc string and a `.json` payload file (a text body is sent as written), and in a mapped step's `body`, `path`, `query` and `headers` templates and step tables, once, where they are written: each becomes a value of its own (`null`, or "not there") and no text is read again, so what a placeholder makes (an argument, an environment value) and a quoted `"#null"` stay text. A step table is read once for the whole step: a column type of your own runs once for each cell, and code that is handed the table sees `null` for `#null` and no key for `#notpresent`. A function in a placeholder (`functions`) can leave a field out by answering with `absent`, which `@autometa/http/steps` (and `@autometa/autometa/http/steps`) exports. A mapped step's table column typed `json` (`table.types`) now reads its cells by the same rule as every `json` column: `#null`, `#notpresent`, a JSON value, or else the text as written. A bare word such as `latte` is the text and no longer `AM4505`; an object, array or quoted string that is not valid JSON still is.

  New technical step `Given the request body is the file {string} with:` takes a two-column table of paths and values, applied in order to the file once its placeholders are filled in, so one payload file serves many cases. A value is read as `#null`, `#notpresent`, a whole placeholder (which keeps its type), a JSON number, `true`, `false`, a JSON string in double quotes, an object or an array, or else as the text as written. A value that is an object, an array or a quoted string and is not valid JSON is `AM4505`.

  `@autometa/gherkin` adds a built-in table column type `json` with the same cell rule: `tableOf({ drink: "json" })`. The row's key is optional and its type is `unknown`, because a cell of `#notpresent` leaves the key out of the row, and a cell that is an object, an array or a quoted string and is not valid JSON is `AM2305`. A runner that registers a parameter type called `json` reads the cells itself. `@autometa/gherkin` also exports `absent`, `isAbsent`, `nullMarker`, `isNullMarker`, `readJsonCell`, `parseJsonCell`, `readMarker` and `plainValue`, which the HTTP steps share, so a suite needs no words of its own for "missing" or "blank". `@autometa/http` now depends on `@autometa/gherkin`, which it already reached through `@autometa/assertions`.

- 7a3849cc2: feat(cli): `autometa steps` imports step files in introspection mode, and review fixes

  - `autometa steps` loads the project in introspection mode, as the `run` preflight does: importing a step file cannot connect, spawn, listen or write outside the temp and cache folders. What a file did is a warning (AM1101 to AM1105) in the report, printed as in the preflight; `--strict` exits 4 on them. A file stopped half-way is listed under "Not checked" (JSON: `unchecked`), and the undefined steps it may define are left out. A file that throws, or calls a guarded API (AM1108), exits 3 and the message names the file and what it threw.
  - `@autometa/http` refuses to send a request while a project is being imported (AM1108), the first caller of `guardIntrospection`'s contract.
  - A step file that fails on a module only the runner resolves (a Vite alias, a runner-mapped path) gets an AM1109 detail saying that Autometa imports step files with jiti, not through the runner.
  - A feature glob that matches no file now selects nothing instead of the whole project (`autometa steps`, the preflight and the manifest).
  - Warnings in the `steps` text report show the definition's file and line (AM2106 and the other plan warnings).
  - The loader (`importIntrospected`) now collects unhandled rejections raised while a file is imported, and in the tick after, as that file's findings (AM1108 for a guard refusal, else AM1109) instead of letting Node end the process, then restores the previous listeners. An unawaited `http.poll()` or any async function that calls the guard is covered.

- 7d190df36: Add `unique` and `run` to the world, and `#(unique)` and `#(uniqueInt)` to HTTP placeholders.

  - `unique.int(name?)` and `unique.id(name?)` make values no other call of the run makes, across all of its workers. An id is `<run>-<worker>-<proc>-<n>`, where `proc` is a short random text chosen once for each process, so ids never collide, even when a host starts a worker again under its old number. An integer is from 1 to 2147483646, taken from a stretch of the run's circle that belongs to the worker. Integers never collide inside a run on the standalone runtime; on Vitest, Jest and Playwright a process cannot know its worker number is new, so it starts at a random place of its stretch and a collision is very unlikely, not impossible. Two runs going at once can also draw the same integer, rarely, and the how-to says how rarely. A name gives the same value for the rest of the scenario and a new one in the next. A range that is used up is `AM2536`.
  - `run.id` is the id of the run, shared with every worker and written as the `id` of `testRunStarted` in the Messages stream, and `run.worker` is the worker's number (`0` with no workers). `autometa run` makes the id (or takes `AUTOMETA_RUN_ID`) and hands it to workers and native runners; the Vitest plugin and the Playwright loader's `register` entry share one from their own process. A bad `AUTOMETA_RUN_ID` or `AUTOMETA_WORKER` is `AM2537`.
  - `unique` and `run` are reserved world names: a fixture of either name is `AM2511`. In HTTP steps `unique` and `uniqueInt` are reserved placeholder roots, so a pack cannot declare them as functions, arguments or saved responses.
  - A worker the standalone runtime starts to replace one that ended gets a new number, so it cannot repeat a value.
  - `sharedState` takes a `{ lifetime: "process" }` option for state that must outlive a sandbox (a Jest worker's second test file). It keeps the same version and AM1021 checks, on a process-wide anchor. The counts behind `unique` use it.

### Patch Changes

- 3142b5a80: Preserve literal technical request paths and absolute URL targets, retain customized pack client types and distinct default response phrases, and normalize file error paths on Windows.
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

- b0c03b209: Removes `@autometa/phrases`, `@autometa/datetime`, `@autometa/bind-decorator` and `@autometa/asserters` from 1.0.

  The first three were re-exported by `@autometa/autometa`, and `asserters` served only `datetime` and `phrases`. 1.0 teaches none of them, so `@autometa/autometa` no longer exports what they exported (`Dates`, `Time`, `convertPhrase`, `Bind` and the rest of their names from the root) and the `@autometa/autometa/phrases`, `@autometa/autometa/datetime` and `@autometa/autometa/bind` subpaths are gone. The packages stay on npm at their last versions; a project that lists one keeps installing it.

  [Packages that are gone in 1.0](https://bendat.github.io/autometa/docs/migrating/from-autometa-v0#packages-that-are-gone-in-10) says what to use instead of each, with before and after examples: a plain function or a parameter type for phrases, `Date` or your date library with `toBeWithin`, `toBeBefore` and `toBeAfter` on `ensure` for dates, an arrow-function property for `@Bind`, and `ensure` for the asserters.

  `@autometa/http` only has a doc comment reworded: `statusCodeParam` no longer names `@autometa/phrases` as its origin.

- fac10ff17: Fix a listener leak: a client with one long-lived signal (a lifetime `signal`, `abortSignal` or a per-call
  `signal`, with no timeout) left an `abort` listener on it for every request.

  - A transport is now always given a signal of the attempt's own, which follows the client's signals and the
    timeout, with the same reason. A custom transport that compared `options.signal` with your signal by identity
    sees a different object.
  - A streamed body is still aborted by those signals while it is read, also when the call has a timeout.

- 1d0133ea7: The query string of a base URL is sent. It was dropped, so `with({ baseUrl: signedUrl })` and `url(signedUrl)` called
  the address without its signature. Parameters added with `.param(...)` follow it.
- 79111df2d: The records of the HTTP steps say what they checked. A status, header or body record has the matcher `status`,
  `header` or `body` and names its response ("status of the order"), and a header or body record now holds the
  expected and received values, with the client's mask rules and declared secrets applied. A record is marked
  `masked` when a mask rule or a declared secret hid something in it, and `withheld` only when it holds no value,
  as for the assertions of a mapping's `check` escape.
- 0bc2dcc7c: A failing check, a `capture` attachment and the request and response an `HTTPError` holds now mask credential headers by their name, not only the values the env declares secret. `authorization` and `proxy-authorization` keep their scheme (`Bearer ‹masked›`), `x-api-key` and `api-key` show `‹masked›`, and `cookie` and `set-cookie` keep the cookie names with the values masked. The names are matched whatever their case. A value registered with `registerSecrets` or declared `.secret()` still shows its own name (`Bearer ‹BARISTA_TOKEN›`). A bearer token that a fixture got from a sign-in used to be printed in full.
- 7b6311518: An empty response body under a status-class schema (`.returns({ "4xx": ... })`) is now `undefined`, as the type says, not `null`. The transport still reports `null`, and a schema for one status still validates an empty body.
- 6df2d461b: The README of `@autometa/http` links the two new HTTP how-to pages, "Map business phrases to HTTP calls" and "Technical HTTP steps", in place of the one page they replace. The old address redirects to the mapped steps page.
- 212793aa2: A retried or repeated scenario starts each attempt with an empty HTTP ledger. `scenarioExchanges()`, `lastHttpResponse(...)` and `ensure.http.last(...)` read the calls of the attempt that is running: before, they also returned the calls of earlier attempts of the same scenario, so a second attempt could match the first attempt's response. The report and OpenAPI coverage are unchanged, and still hold the calls of every attempt. The executor's attachment context gains an optional `attempt` (one object for each attempt) that the ledger keys on; a runner that does not set it keeps the ledger per scenario, as before.

  `ExecutorRuntime` is documented for host authors: `currentTestName()`, `skipCurrentTest()` and `reportOutcome()` are called inside the test's own async context, so a runtime that runs tests at the same time answers from that context. A test pins it.

- 99d2eaabc: Trimming the slashes of a route, a base URL or a path no longer uses a regex, which took time quadratic in a long run of `/` in the middle of a value. The result is the same. A run of 100,000 slashes now finishes at once.
- 115dbd20a: A failed check in a mapped HTTP step (`@autometa/http/steps`) is now an `EnsureError` from `@autometa/assertions`, the class every other failed assertion throws. `MappedCheckError` extends it and keeps its message, so `instanceof EnsureError` and the reporters treat a mapped failure like any other, and the error carries the response status as `actual`.
- 3cfb52105: A step of a `defineHttpSteps(...)` mapping is now located at its own entry in your mapping file, not at the line of the
  `defineHttpSteps(` call: in `autometa steps`, the report, a failed check's `mapped in` and a refusal of that entry. An
  entry that is not written as a key in that file keeps the call's line.
  `autometa verify` takes a load error's line from the location the error names.
- 73bc0adbe: A failed check no longer prints, in `Expected:`, `Received:` or its diff, a value that a `mask` hides by field or header
  name, including what the check expected there when nothing was received. Both sides show `‹masked›`, and when that value is what differed the failure says so without it
  (`a masked field differs: $.token`). This covers body, message, attribute and header checks, base64 under `data` or
  `data_base64`, and the failures of a mapped check's own `check` function. A failure held inside another (`ensure.eventually`, `ensure.all`, `toThrow`, an error's `cause`) is masked the same way. A table column is masked by the field its heading reads, so `Access Token` follows `accessToken`. A value expected under a name a mask could reach from anywhere in a body is also taken out of the finished words, so some such values now read `‹masked›` where the compared field was not the masked one.
- 4ea88795e: More credentials are masked by default: the query parameters `upload_id` (a resumable upload's session id), `access_token`, and CloudFront's `Signature` and `Policy` join the signed-URL names, matched without regard to case. A URL in a `Location`, `Content-Location`, `Link` or `Refresh` response header is masked by the same names, in the capture attachment, the ledger's redirect hops, failure output and the response an error holds. Nothing that was masked is shown now; the response the test receives is unchanged. A `reveal` still shows a built-in name for one request.
- a7c662117: `.path({ ... })` refuses a value that would make a whole URL segment `.` or `..` (or `%2e` in either case), with AM4108, instead of sending a request that a URL resolves to a parent path. `jobs/{id}` is checked as `jobs` and `{id}`; `a.b`, `..a` and `v1.2` are still sent.
- c2340f7cc: The error for a response body that is not JSON, thrown when plain text responses are off, now quotes the start of the body as plain text. It no longer colours it with `cli-highlight`: an exception message goes to reports, JSON documents and logs, where the colour codes showed as escape sequences. `cli-highlight` is no longer a dependency of `@autometa/http`, which also takes about 100 ms off the time `@autometa/http` takes to load.
- 4de963837: An `HTTPError` from a client built without `httpClient(...)` no longer carries the raw request and response. Its message, request, response and cause are masked by name as the runner's are: the built-in credential headers and signed-URL parameters, the config's `reporting.mask`, the client's and the request's `mask`, and no `user:pass@` in any URL. The value of a masked query parameter written into `baseUrl`, as in a signed URL, is hidden where a cause repeats it, and so is a masked value of a body given as text, bytes or base64. A masked value is searched for as it is, URI-encoded and JSON-escaped. A cause that repeats a masked value is held as an `Error` with its name, message, stack, system codes and causes, masked; a cause that holds nothing secret is the value that was thrown. Read a raw value from what you sent, or from the response a call returned: the error does not keep it.

  With the runner too: userinfo no longer shows in an error or a recorded URL, a cause that repeats a secret is masked, a field a `mask` names is masked in a body that is a class instance, a body that refers to itself no longer keeps a way back to its unmasked original, a declared secret in a `URLSearchParams` or `FormData` body is masked, and a `Blob` or a stream is held as a description (`‹omitted: stream›`), never its content. A streamed response body that a call throws on, or retries past, is cancelled.

- 109c32fec: A failing technical HTTP step's `Step definition` frame names the step that matched. The built `@autometa/http/steps` entry carried source maps that were off by a few dozen lines, so the frame pointed at a neighbouring `Then`; the package now builds without Rollup's tree-shaking pass, which wrote them wrongly.
- b124a885e: The HTTP steps declare the table and the doc string they read, as suite-tree steps now must: `the headers are:`, `the query parameters are:`, `the request body is:`, `the response matches:`, `the response contains:`, and every mapped action and check. Each is optional, so a step that needs one and finds none still fails with its own `AM4505`. A doc string on the world is read as its `content` and `contentType`. Nothing changes for a feature.
- 5c55049a3: A request that gets no response now fails with `GET <URL> failed: <reason>` (for example `connect ECONNREFUSED`, `getaddrinfo ENOTFOUND host`, or `the request was aborted`) instead of `Failed to execute HTTP request`. `HTTPTransportError` exposes `method` and `url`, and keeps the original error as `cause`. Secrets are masked as elsewhere in the package, and a URL's userinfo is never shown.
- 19ea2eb19: An unknown key given to `pack.with(...)` on a pack from `defineHttpSteps` is refused at the line that makes the copy, not the line that defined the pack. The AM4501 message names the calling file and line, as the tier-1 `httpSteps.with(...)` refusal already did. The steps the copy registers keep the definition's source, where the mapping is written.
- 8be7c3be0: A step of a `defineHttpSteps(...)` mapping is now located in your mapping file, at the line of the `defineHttpSteps(` call. It was a line of `@autometa/http`, the same one for every mapped step, so `autometa steps` (AM2102, AM2107), the step definitions the executor reports and the failure of a check all named the package and not your file. The `mapped in …` location of a failed check and the location in front of an `AM43xx` / `AM45xx` message also named the package, rather than your file, when `@autometa/http` was an installed copy or a split `dist/chunk-*` file, because the frames were skipped by their path text; they are now judged by the owning package's name, as the other call sites are. The path is relative to the project root, with `/`, worked out when a message is built: a host imports step files before the tree knows the project, so `@autometa/project` now records the root (shared state `@autometa/project/root`) before it imports them, in `featureEntry`, `featureEntrySync` and `loadProject`. `captureCallSite` in `@autometa/scopes` takes a `through` option (package names whose files are skipped, source or built), and `@autometa/suite-tree/internal` gains `captureSourceOutside` and `withStepSource` for a library that registers steps on a project's behalf.
- e33352c35: Use neutral example names in the examples quoted by two error messages.
- c341ae79b: Roll prerelease tag to rc.1+ for the v1 rewrite packages (rc2 drop).
- 71334e0a8: The public API now explains itself in the editor: every export and public member of these packages has a summary, functions and the methods you call have an example that is type-checked against the source, and options say what they default to. Comments that described the behaviour wrongly are corrected. Comments only: nothing behaves differently.
- Updated dependencies [84298e057]
- Updated dependencies [d0dda18f2]
- Updated dependencies [9f818f0b9]
- Updated dependencies [201ccf8f0]
- Updated dependencies [0d5190b80]
- Updated dependencies [98dde2613]
- Updated dependencies [d30c3f7f4]
- Updated dependencies [f84db2961]
- Updated dependencies [6a931e738]
- Updated dependencies [18421bcad]
- Updated dependencies [c07379348]
- Updated dependencies [5b1e84a01]
- Updated dependencies [c97b071b9]
- Updated dependencies [2400eb6a4]
- Updated dependencies [8c26bb0f5]
- Updated dependencies [9088798f6]
- Updated dependencies [89999cbd2]
- Updated dependencies [805ddf77d]
- Updated dependencies [7b863ac9b]
- Updated dependencies [3f1edff89]
- Updated dependencies [8782b3eba]
- Updated dependencies [15e4d84f5]
- Updated dependencies [5d7ccb7d4]
- Updated dependencies [15e4d84f5]
- Updated dependencies [15e4d84f5]
- Updated dependencies [0c8261b34]
- Updated dependencies [897d8a142]
- Updated dependencies [8ededb1ed]
- Updated dependencies [1dde2163b]
- Updated dependencies [a96d0fa71]
- Updated dependencies [34bca15d1]
- Updated dependencies [ae0dfe1bb]
- Updated dependencies [635f00897]
- Updated dependencies [8b7d92250]
- Updated dependencies [5ff19521b]
- Updated dependencies [3fa9189a2]
- Updated dependencies [feb820939]
- Updated dependencies [53f5350f6]
- Updated dependencies [f5f29a25b]
- Updated dependencies [d118451fe]
- Updated dependencies [4fe044d3b]
- Updated dependencies [d56664af4]
- Updated dependencies [834e85810]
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
- Updated dependencies [79111df2d]
- Updated dependencies [fc546dd78]
- Updated dependencies [86550968d]
- Updated dependencies [08bc1c0aa]
- Updated dependencies [a7cb693f1]
- Updated dependencies [05e97b012]
- Updated dependencies [194871e06]
- Updated dependencies [62390c4bd]
- Updated dependencies [8be7c3be0]
- Updated dependencies [84b0c3801]
- Updated dependencies [5faaab289]
- Updated dependencies [e33352c35]
- Updated dependencies [dc873234c]
- Updated dependencies [5df1a4541]
- Updated dependencies [606deadc7]
- Updated dependencies [7e0398b88]
- Updated dependencies [a717edd15]
- Updated dependencies [6956ac7e2]
- Updated dependencies [e6f5e895e]
- Updated dependencies [f20e35063]
- Updated dependencies [4402c7a3b]
- Updated dependencies [bcf76a3f1]
- Updated dependencies [31f8873a8]
- Updated dependencies [7fe229953]
- Updated dependencies [9248b0ddb]
- Updated dependencies [4c2efd592]
- Updated dependencies [1688317d4]
- Updated dependencies [0c7157b45]
- Updated dependencies [4824843dd]
- Updated dependencies [51eddd9f1]
- Updated dependencies [521a6576d]
- Updated dependencies [348cccd34]
- Updated dependencies [c341ae79b]
- Updated dependencies [a17067b94]
- Updated dependencies [e6b5f88c7]
- Updated dependencies [bce4f5bbe]
- Updated dependencies [a9d0fde20]
- Updated dependencies [9b341eb21]
- Updated dependencies [52ebafc0b]
- Updated dependencies [8ee6e82c2]
- Updated dependencies [7947b8a49]
- Updated dependencies [523a84ffd]
- Updated dependencies [dc81f1cfa]
- Updated dependencies [7fceebdc9]
- Updated dependencies [ae3b5d3ee]
- Updated dependencies [c5b0b06fe]
- Updated dependencies [d85bc5a91]
- Updated dependencies [1b12183df]
- Updated dependencies [539341a9c]
- Updated dependencies [72c70b867]
- Updated dependencies [f6a6af76b]
- Updated dependencies [202ccae63]
- Updated dependencies [1b016528f]
- Updated dependencies [9a4243fea]
- Updated dependencies [6eec473b8]
- Updated dependencies [8344526ba]
- Updated dependencies [933181947]
- Updated dependencies [46ffc2386]
- Updated dependencies [78db7cef9]
- Updated dependencies [8b7d92250]
- Updated dependencies [01d1c0d5d]
- Updated dependencies [2e3f517a5]
- Updated dependencies [f4d60ecee]
- Updated dependencies [d7cdcd93c]
- Updated dependencies [bf773cb59]
- Updated dependencies [aac3390bd]
- Updated dependencies [a8db0974c]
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
- Updated dependencies [0c6549453]
- Updated dependencies [1bd3dbe54]
- Updated dependencies [71334e0a8]
- Updated dependencies [09aae0fa0]
- Updated dependencies [eba2474dc]
- Updated dependencies [7d190df36]
- Updated dependencies [de7f60efe]
- Updated dependencies [373439e50]
- Updated dependencies [041df415d]
- Updated dependencies [39896e93e]
- Updated dependencies [a70fb8723]
- Updated dependencies [5289b99c1]
- Updated dependencies [62a17415d]
- Updated dependencies [e7ac67526]
  - @autometa/assertions@1.0.0
  - @autometa/suite-tree@1.0.0
  - @autometa/env@1.0.0
  - @autometa/errors@1.0.0
  - @autometa/gherkin@1.0.0
  - @autometa/openapi@1.0.0
  - @autometa/status-codes@1.0.0

## 2.0.0-rc.9

### Minor Changes

- 201ccf8f0: Every `ensure` assertion is now recorded on the step or hook it ran in, and the report lists a step's assertions in order:
  a quiet count on a step that passed, open rows on one that did not. A passing record holds the matcher, label, place and
  expected text, never the value checked beyond the `compared` summary; a failing one holds the redacted diff. The built-in
  HTTP body, attribute and header steps record their assertions without values.

  The built-in HTTP status steps record their check ("status is 201").

  The stack of a failed matcher now starts at the line that called it, without the matcher's own frames;
  `AUTOMETA_STACK=full` keeps them.

### Patch Changes

- Updated dependencies [201ccf8f0]
- Updated dependencies [373439e50]
  - @autometa/assertions@1.0.0-rc.9
  - @autometa/suite-tree@1.0.0-rc.2

## 2.0.0-rc.8

### Patch Changes

- fac10ff17: Fix a listener leak: a client with one long-lived signal (a lifetime `signal`, `abortSignal` or a per-call
  `signal`, with no timeout) left an `abort` listener on it for every request.

  - A transport is now always given a signal of the attempt's own, which follows the client's signals and the
    timeout, with the same reason. A custom transport that compared `options.signal` with your signal by identity
    sees a different object.
  - A streamed body is still aborted by those signals while it is read, also when the call has a timeout.

- Updated dependencies [84298e057]
- Updated dependencies [de7f60efe]
  - @autometa/assertions@1.0.0-rc.8
  - @autometa/suite-tree@1.0.0-rc.1

## 2.0.0-rc.7

### Major Changes

- 15e4d84f5: refactor(errors)!: the HTTP errors extend `DiagnosticError` (D-115). A failed expectation is a failure, so it has no code (AM4103 is retired)

  Breaking:

  - `HTTPBuilderError` (AM4101 to AM4109) extends `DiagnosticError`. Its message and code are unchanged; `detail` is the text after the code, and `docs` is its section in the error-code reference.
  - `HttpStepsError` (AM4501 and the others of `@autometa/http/steps`) extends `DiagnosticError`. The message is `AM4501: src/packs/orders.http-steps.ts:9: text` where it was `AM4501 src/packs/orders.http-steps.ts:9: text`. `detail` is the text after the code, with the location, and `location` is unchanged.
  - `IntrospectionRefusal` (AM1108) extends `DiagnosticError`: its message is `AM1108: ...` where it was the bare text, and its `name` is `IntrospectionRefusal` where it was `IntrospectionGuardError`.
  - `HTTPStatusError`, which `res.expect(...)` throws, is a failure: it has no `code`, and its message starts with the method and the URL (`GET https://... responded 404 (Not Found); expected 200.`) where it began `AM4103: `. `AM4103` is no longer emitted and its section is retired.
  - `HTTPError`'s `name` is the string `"HTTPError"`, not the constructor's name, which the ES build renames.

- 10efd1bcd: The axios transport is no longer shipped. `createAxiosTransport` and the `AxiosLike`, `AxiosRequestConfigLike` and `AxiosResponseLike` types are removed from `@autometa/http`, and so from the `@autometa/autometa/http` mirror. The fetch transport is the only one that ships, and `@autometa/http` no longer depends on axios for anything it ships. The axios transport is a recipe: its code is in the HTTP client reference under Transports, to copy into a project that wants an existing axios instance or Node stream semantics.

  Breaking: an `import { createAxiosTransport } from "@autometa/http"` (or from `@autometa/autometa`) no longer compiles. Copy the recipe into the project, import it from there, and pass the same axios instance as before.

- c6ea7e490: A response body is read by its `Content-Type`, as the web does (D-163), and never by trying JSON first. A JSON type (`application/json` and any `+json` type, such as `application/problem+json`) is parsed. `text/*` and XML (`application/xml`, any `+xml` type) are a string, decoded by the `charset` parameter (`latin1`, `iso-8859-1` and the other labels the runtime knows; UTF-8 when there is none). Any other type (`image/png`, `application/pdf`, `application/octet-stream`) is a `Uint8Array`. A `204`, `205` or `304`, a response to `HEAD` and an empty body are `undefined`. A response with no `Content-Type` is a string when its bytes are valid UTF-8 and bytes when they are not, and is never taken for JSON, so a server that omits the header does not get its `"123"` turned into a number. Before, a text `123` became the number `123`, an HTML `502` page threw a JSON parse error, and a binary body became a garbled string.

  Breaking: `allowPlainText(...)` and `sharedAllowPlainText(...)` are removed, with the `allowPlainText` of `MetaConfig` and of `SchemaConfig`. A text response is always readable, so delete the call. A body that says it is JSON and is not fails, on a success status (2xx), with the new `AM4110`, which shows the status, the content type and the start of the body (500 characters, with `.secret()` values masked), as `HTTPBodyError` with `status`, `contentType` and `excerpt`. On any other status the body stays text (decoded by its charset) and the status handling runs on it, so a proxy's HTML `502` that kept `application/json` is a `502`: refused by `throwOnServerError`, retried by the default 5xx rule, with the page in `response.data`. A text body whose `charset` the runtime cannot decode fails with the new `AM4111`. `transformResponse` is now `transformResponse(data, { status, method, headers, parseAs })`, where it was `transformResponse(allowPlainText, data)`.

  Add `.parseAs("json" | "text" | "bytes")` and `.sharedParseAs(kind)`, the explicit override for a server that sends the wrong type: the request reads its body as that kind whatever the `Content-Type` says, and never guesses. `.parseAs(null)` goes back to reading by the type. A JSON body sent as `text/plain` is now `.parseAs("json")`, not a silent parse.

  The fetch transport reads the body as bytes (`arrayBuffer()`, with `text()` as the fallback for a response that has none), so an image is not garbled and a `latin1` page is decoded as `latin1`. A transport of your own may still hand over a decoded string or an object it parsed itself: a string is taken as the text, and an object as the parsed body. The axios recipe in the reference asks axios for bytes (`responseType: "arraybuffer"`), because axios otherwise parses JSON itself and turns a text `123` into a number; copy the new recipe.

  A typed response keeps its types. A schema that fails on a body that is not JSON now says what arrived (`text (text/html)`, `3 bytes of image/png`) and how to read it, in `HTTPSchemaValidationError`, where it said only that validation failed. The HTTP steps (`the response matches:` and `contains:`, and the mapped `matches` and `contains`) fail with the same words when a JSON payload meets text or bytes, instead of a diff of a string against an object. A failure and the `capture` rendering show a binary response body as its size and type (`3 bytes of image/png`), never as text.

  `@autometa/autometa` re-exports `@autometa/http`, so its surface changes with it: `HTTPBodyError`, `BodyKind`, `ContentType` and `ResponseBodyContext` are new exports, and `transformResponse` has the new signature.

- 976247563: A request to another origin (scheme, host or port) than the client's base URL no longer carries the client's
  credentials: the `authorization`, `proxy-authorization`, `cookie`, `x-api-key` and `api-key` headers, token and
  signed-URL query parameters, and anything a `mask` names, whether the client, a plugin or an `onSend` hook added them.
  Plugins and every other setting are kept, so deriving a client for another host or a signed URL is safe.

  To migrate, where a suite points a client at a second service that takes the same credential, add
  `keepCredentials: true` (on `HTTP.create`, `with` or `httpClient`, `.keepCredentials()`, or one request's options), or
  give that service's headers together with its `baseUrl`.

- fc546dd78: **Breaking:** a key that a mapping does not take is refused when the mapping loads, and tier 1's pack exposes only its response.

  A key that `defineHttpSteps` or `httpSteps.with(...)` did not take was ignored: `suceeds: 201` ran the action with the default status and passed. It is now refused with `AM4501`, which names the nearest key and the keys the object takes, in a mapping's config, an action, a check, a table, `pack.with(...)` and `httpSteps.with(...)`. An action with `call` also refuses the request keys (`path`, `query`, `headers`, `withoutHeaders`, `body`, `returns`), since a call makes no request; a `steps` key is refused, as the mapping has no composite step.

  `httpSteps.state` exposes `response` only. The types `RequestDraft` and `SavedResponseRecord` are no longer exported from `@autometa/http/steps`, and `httpSteps.state.draft` and `httpSteps.state.saved` are gone from the types.

  The one-line fix: remove the ignored key, or correct its spelling to the one the message suggests (`suceeds` to `succeeds`). A hand-written step that read `httpSteps.state.saved` reads the saved response by its phrase through `And I save the response as` and the templates instead.

  `@autometa/suite-tree`: `@autometa/suite-tree/internal` exports the wording of the unknown-key refusal (`nearestKey`, `joinList`), so `@autometa/http` words its AM4501 the same way. Nothing public changes.

- 9e0a2ed72: A request made in a `Given` is setup and must succeed. A mapped action reached through `Given`, or an `And` or `But`
  after one, now fails at its own step, with the exchange, when the answer is outside its `succeeds` statuses (`2xx` by
  default). It used to store the response and go on. Say `mustSucceed: false` on an action whose setup is expected to be
  refused; `mustSucceed: true` holds a `When` to the same rule. The technical steps add
  `Given {METHOD} {word} succeeded` for the eight methods. Needs the `step.type` of this release's `@autometa/suite-tree`.
- 28c6f7ae8: `httpClient()` brings the HTTP matchers and `ensure.http.last(...)` to the node that declares it and every node below, so a step asserts on a response with `ensure(res).toHaveStatus(202)`, `toHaveHeader`, `toBeCacheable` and `toHaveCorrelationId` and writes nothing to register them. They are `defineMatcher` values: `.not`, `is`, soft nodes, `ensure.all` and `eventually` come from the engine. `httpMatchers` (and the type `HttpMatchers`) are exported from `@autometa/http/runner` and `@autometa/autometa`, for a tree that has no `httpClient()` and opts in with `assertions: { matchers: { ...httpMatchers } }` (such a tree has no `ensure.http`, which needs the ledger). `httpClient()` is now typed `BringingFixtureDef`, and `HttpBrings` names what it brings.

  `toHaveStatus` narrows: on a hard, positive chain, a status, a class or a list of them narrows a response union typed by `.returns({ ... })`, as `res.expect(...)` does, so `ensure(res).toHaveStatus(202).value.data` is the 202 body. `ensure.http.last(...)` is read both ways (`ensure.not.http` too), so its chain is a `FacetChain` and proves nothing about the reply.

  `toHaveStatus` takes the grammar of `res.expect(...)`, through the same parser: a status, a class, a reason name, a comparison, or a list of these, any of which will do. **A list of two numbers means "either" here**: `toHaveStatus([200, 299])` is a 200 or a 299, where `ensureHttp(res).toHaveStatus([200, 299])` read it as the range. Write `"2xx"` or `">=200"` for a range. A bad expectation fails with AM4104, which now names the call that was given it (`toHaveStatus(...) was given ...`).

  A failed HTTP matcher shows the status, the header's value or the parsed `Cache-Control` directives after `Received:`, and never the response, which holds its request and its headers. `@autometa/http` exports the checks behind the matchers (`httpChecks`, `HttpCheckVerdict`), pure functions with no suite-tree import; `NarrowByStatus` and `StatusNarrowing` are exported from `/runner` for package authors.

  `ensureHttp`, `httpAssertionsPlugin` and their types are removed in the same release, with no alias (see the changeset `remove-ensure-http`); `ensure.http(res)` is gone too. A matcher of your own can also clash: a node with `httpClient()` that declares a matcher of its own named `toHaveStatus`, `toHaveHeader`, `toBeCacheable` or `toHaveCorrelationId` (a different value from `httpMatchers`' own) now fails with AM2502, as does one below it. Rename it, or drop it if it was `httpMatchers`' own.

- 5c7b69c54: The outcome steps in `@autometa/http/steps` now check that a status agrees with its verb. `my {string} request succeeded with` a status of 400 or above, and `my {string} request failed with` a status below 400, fail with `AM4506` when the step runs, whatever the service answered. A redirect (3xx) is a success. A class is judged by its class, so `succeeded with "4xx"` is refused and `failed with "4xx"` is accepted. Documents the six outcome steps in one pack, the verb rule, `keyword`, `query`, `headers`, `withoutHeaders`, `returns` and `operation:` in the mapped steps guide, and a "Coming from Karate" section.

  **Breaking change in `@autometa/http` (`AM4506`).** Before this change the verb was ignored when a status was given: `my "Place Order" request succeeded with "Conflict"` passed on a 409. It now fails with `AM4506`, and the message names the verb that fits. Fix the step, for example to `my "Place Order" request failed with "Conflict"`. No outcome step is removed: `httpOutcomeSteps` keeps all six.

- 606deadc7: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.
- 9b68b80e0: Remove the old HTTP assertion API, with no alias and no deprecation. The HTTP matchers are now `defineMatcher` values that `httpClient()` brings (see `http-matchers-brought`), so these have no caller left:

  - `ensureHttp(response, options)`, and its chain type `HttpEnsureChain`. Use `ensure(response).toHaveStatus(...)`, `toHaveHeader`, `toBeCacheable` and `toHaveCorrelationId` on a node with `httpClient()`, or with `...httpMatchers` in its `assertions.matchers`.
  - `ensureHttp(res, { negated: true })` and `ensure.not.http(res)`: use `ensure(res).not`.
  - `ensure.http(res)`, and `httpAssertionsPlugin()` with its facet type `HttpAssertionsFacet`: `ensure(res)` needs no plugin to register.
  - `StatusExpectation`: use `ExpectedStatus`. The expectation is the grammar of `res.expect(...)`, so the range `[200, 299]` is now "either of these two statuses"; write `"2xx"` or `">=200"` for a range, and a comparison or a class in place of `{ min, max }` or a predicate.
  - `fromHttpResponse(res)` and `fromFetchResponse(res, data)`: pass the response itself. `HttpResponseLike` takes an `HTTPResponse`, a fetch `Response` or an axios response.

  `ensure.http.last(filter)` is unchanged, on a node with `httpClient()`. `lastHttpResponse`, `HttpExchangeFilter`, `scenarioExchanges`, `HttpResponseLike`, `HeaderExpectation`, `CacheControlExpectation` and `ExpectedStatus` stay. The migration guide has the table of rows, in its section on HTTP assertions.

- 7947b8a49: A `run` fixture's value is data (D-155). It is made once for the whole run and handed to everything that reads it, in every worker, so it holds strings, numbers, booleans, `bigint`, `null`, `undefined`, `Date`, `Uint8Array`, arrays and plain objects, and nothing else. What a copy to a worker would drop or change is refused too, with one worker as with several: a non-enumerable property, a `Proxy`, bytes that are not extensible, and bytes that do not own their whole buffer. Every `Date` in the value is frozen. When the factory finishes, one walk over the value refuses the first member that is not data, with the new error `AM2535`, which names the path (`cafe.client is a CafeClient (a class instance)`) and says to share the data and build the live object in a `worker` fixture. A run fixture that fails the check fails every read, and what its factory opened with `cleanup.add` is still closed. The value that passes is deeply frozen: a write to it throws JavaScript's own `TypeError`.

  **Breaking.** A `run` fixture that returns a client, a connection, a `Map` or anything else with a prototype of its own now fails with `AM2535`. Return what a worker needs to build it (an address, a token, ids) and build it in a `{ scope: "worker" }` fixture from the run fixture's value: `client: fixture(({ app }) => new CafeClient(app.cafe.url), { scope: "worker" })`. What only the run's teardown needs stays in the factory and ends with `cleanup.add(...)`.

  `fixture`, `override` and `packageFixture` with `scope: "run"` check the factory's result with the new type `RunData<T>` (exported from `@autometa/suite-tree` and `@autometa/autometa`): a function member, a class with methods, a `Map`, a `Set`, a promise or a symbol in the value is a compile error at the factory, and the value is read-only wherever it is read. The general signatures of the three take `Exclude<Scope, "run">`, exported as `NotRunScope`, so a `scope` held in a variable of the type `Scope` no longer fits them: write `"run"` where it is meant. A class with fields and no methods looks like a plain object to the compiler, so only the run-time check catches it.

  `@autometa/http`: `httpClient(options, { scope })` no longer takes `scope: "run"` in its types: a client is a live object, so it cannot be a run fixture's value. Use `worker`, or build the client in a `worker` fixture from run data.

- ae3b5d3ee: State that copies of the package share is kept through `sharedState` from `@autometa/errors`, under the names `@autometa/<package>/<name>`. Nothing changes for a suite whose Autometa packages come from one release.

  The suite tree's registry, epoch and internal maps, the executor's host-end handlers, step scope, attachment context, attach function and thrown relay, the `ensure.all` scope of assertions, the event bus, env's redactor and http's error view and ledger were kept on `globalThis` under keys in three styles (`Symbol.for("@autometa/...")`, a `"__AUTOMETA_..."` string, and a `Symbol.for` with a path of its own). They are now entries of one table, each with the version of its shape, so a process that holds two releases that disagree about one of them fails with AM1021 at the call that found out, instead of reading nothing. Packages that read a state without importing its owner (assertions reads the step scope, http reads the attach function and the introspection flag) call `sharedState(...).read()`.

  `@autometa/events` and `@autometa/assertions` gain `@autometa/errors` as a dependency. **Breaking:** the old keys are not read, and a release from before this change does not use the table, so a process that mixes releases from before and after it does not share these states and AM1021 cannot report it: HTTP attachments go missing under an older executor, and assertions under an older executor do not collect soft failures. Upgrade the Autometa packages together.

### Minor Changes

- 8c3da4753: `httpClient(options | (world) => options)` from the new `@autometa/http/runner` entry point is the HTTP client as a package fixture of the suite tree: `http` at the top of the world, one client per scenario unless a scope is given. Base URL and headers come from the typed `env`. Every call through it, and through any client derived from it, is recorded in the exchange ledger (`scenarioExchanges()` lists the calls in the order they were made) and cancelled when the fixture's scope ends, after the scope's cleanups have run, so a cleanup can still call the client. `capture: true` also attaches a rendering of each exchange, and the request and response an `HTTPError` holds, with `.secret()` env values masked: in headers, URLs (written, URL-encoded or form-encoded) and bodies (masked before they are cut, bytes shown as text), and in the credentials of a Basic `Authorization` header.

  `HTTP.create` and the new `client.with({ baseUrl, headers, timeout, retry, spec, signal, transport })` take the same settings, `withoutHeader(name)` drops an inherited header, and a header whose value is `undefined` is skipped. Header names are now case-insensitive when they are set, replaced or removed (`Api-Key` replaces an inherited `api-key`, and so does a per-call `headers` value). An abort of the client's or the call's signal during a retry's backoff (or while its `delay` or `retryOn` callback is pending) ends the wait and rejects at once.

  **A change to `use()`, for existing users.** `use(plugin)` now registers the plugin on the client it is called on and on clients derived from it afterwards. It no longer reaches a client derived from it before the call, and a `use()` on a derived client no longer reaches the client it was derived from or its siblings (before, every client in a family shared one plugin list). Migrate by calling `use()` before deriving (`HTTP.create(...).use(plugin).route("orders")`), or by calling it on the derived client; `HTTP.create({ plugins })` and `HTTP.registerSharedPlugin` are unchanged. The reference shows a before and after. Axios and fetch transports merge a per-call `headers` option case-insensitively. The built `@autometa/http/runner` shares one copy of `HTTP` and of the error classes with `@autometa/http`. `@autometa/suite-tree` and `@autometa/env` are optional peer dependencies, needed only by `@autometa/http/runner`; the main entry imports neither.

- 84c7df10f: `parseAs` is a setting on the client: `HTTP.create({ parseAs })`, `http.with({ parseAs })` and the `httpClient(...)` fixture options take `"json" | "text" | "bytes"` (or `null` to clear one the client inherited). It is the same setting as `sharedParseAs(kind)`: every request made from the client, and from a client derived from it, reads its body as that kind whatever its `Content-Type` says, and a request's own `.parseAs(...)` still wins. A server that sends JSON as `text/plain` is now declared once, where the client is made, instead of in a Before hook.
- 6748714df: A message sent or read through an envelope is shown decoded, and masked inside the envelope.

  - A failed HTTP step and the `capture` attachment show `message (pubsub-push): …` and its attributes before the wire
    body. A check that reads a message in a response shows that one too.
  - Declared secrets and masked fields are masked inside an envelope's data and attributes: in failures, the `capture`
    attachment and the request and response an `HTTPError` holds. A wire body that cannot be written without the value is
    withheld. What is sent and received is unchanged.
  - Base64 under a `data` or `data_base64` member of any recorded body is masked inside and encoded again when it holds
    something to mask.
  - `.message(...)` reads the payload and attributes when the request is sent, as `.data(...)` reads its object, for
    every envelope: a change made to them before the send is now part of a Pub/Sub push too. `request.message` is a
    copy of exactly what was sent, not the object you passed.

- 3011f3c48: HTTP steps send and check "the message" inside an envelope (Pub/Sub push, CloudEvents, your own).

  - Technical steps: `httpSteps.with({ envelope })`, then `Given the message is:`, `the message is the file {string}`
    (and `... with:`), `the message attributes are:`, and `Then the message at {string} matches:` / `contains:`,
    `the response message matches:` / `contains:`, `the message attributes at {string} contain:`. Without an envelope they
    fail with `AM4508`.
  - Mapped steps: `envelope` on the config or an action, `message` and `attributes` beside `body`, and `message: true` or
    `{ at }` on a check, with `ctx.message` in `check`.

  The new step texts are part of `httpSteps`, so a step of your own with the same text is now ambiguous with it.

- 453a5449e: Envelopes: send and read the layers of a message delivered over HTTP. `@autometa/http/envelopes` (and `@autometa/autometa/http/envelopes`) exports `defineEnvelope`, `nest`, `pubsubPush`, `cloudEvents.structured`, `cloudEvents.binary`, `debezium` and `EnvelopeError`. An envelope is a name with `wrap(message)`, which gives the body and headers of one layer, and `unwrap(delivery)`, which reads them back. `nest(outer, inner)` composes two: `nest(pubsubPush({ subscription }), debezium())` is a Debezium change event inside a Pub/Sub push, and a binary CloudEvent around a Pub/Sub push is what Eventarc delivers.

  `HTTP.message(envelope, message)` derives a client that sends the message as the envelope writes it, and keeps the readable message on the request as `request.message`.

  `unwrap` also gives what a layer carries besides the payload in `context` (a CloudEvent's `type`, `source` and `subject`, a Pub/Sub message's `subscription`), and `wrap` reads it, so one message can set its event type.

  An `unwrap` of a delivery that is not the envelope's shape, and a `wrap` of a message the envelope cannot carry, fail with the new `AM4509`, which names the envelope, what it expected and what it found. Adds the how-to "Test an event consumer", the envelopes API reference and a section in the HTTP client reference.

- 1f406f786: Add the HTTP exchange ledger: `ledgerPlugin()` records each call of a client as one `application/vnd.autometa.http-exchange+json` attachment on the step or hook that made it (method, template, status, duration, attempts, the names of the query parameters and headers, the step (the attachment itself links to its test step, test case and pickle); never a header, query or body value), and `scenarioExchanges()` returns the records of the scenario running now. The record also lists `fields`: the paths and JSON types of a JSON response body (never values; maps whose keys may be data collapse to `path.*`; capped at 8 levels and 200 paths with `fieldsTruncated`), taken when the response arrives and before any hook or validator reads it. A retried call is one record whose `attempts` counts the tries. Outside an Autometa run the plugin does nothing and the client behaves as before.

  Plugin callbacks now receive `exchange` (`{ key, attempt }`): the same `key` for every attempt of one call and a 1-based attempt number. A plugin can add `onParsed`, called for each attempt right after its body is parsed and before `onReceive` hooks and schema validation. A plugin can also add `onSettled`, called once when the call is over (after the last attempt, with the response when one arrived and the error when the call failed), so it can record a call as a whole: `onResponse` and `onError` also fire for attempts that are retried, and a response can be followed by a retry when a later plugin throws. `HTTPRequest` gains an optional `template` (the path template the request was built from; nothing sets it yet, a plugin can).

  Add `HTTP_EXCHANGE_STRICT_SCHEMA`: the record's JSON Schema with `additionalProperties: false` on every object, which this package's own tests validate with so that an undeclared field (a header value, a URL) fails. `HTTP_EXCHANGE_SCHEMA` stays tolerant of unknown fields, for readers.

- 5b804345e: Define the HTTP exchange record that the ledger will write (OpenAPI design 7.1): `HttpExchangeRecord` (`version: 1`, like every Autometa record), its JSON Schema `HTTP_EXCHANGE_SCHEMA`, the `HTTP_EXCHANGE_MEDIA_TYPE` (`application/vnd.autometa.http-exchange+json`) and `httpExchangeAttachment(record)`. A record holds the method, the path template when the request had one, the status, the duration, the attempts, the names of the query parameters and headers sent, and the step it was made in (the attachment itself links to the test step, test case and pickle). It never holds a header or body value. Nothing writes the record yet.
- a0c588380: A `#(...)` placeholder can call a function: `#(base64(json(change)))`. Calls nest, take paths, numbers and single-quoted text (`\'` for a quote), and can be followed by a path (`#(parseJson(decodeBase64(pushed.data)).after.id)`). There are no operators and no code. The built-ins are `json`, `parseJson`, `base64`, `base64url`, `decodeBase64`, `urlencode`, `gzip` and `file('name')`, which reads a payload file the way `Given the request body is the file` does. A pack declares its own with a `functions` option, on `httpSteps.with(...)` and on `defineHttpSteps(...)`; a built-in name, or a value that is not a function, is `AM4501`. A text that a function makes from a secret is masked in the ledger, the failure output and the report. An unknown function, a call that is never closed, and any other placeholder that cannot be read are `AM4502`, with the nearest function name; a function that throws, or makes bytes where text is wanted, is the new `AM4510`. Documents functions on the technical and mapped steps pages.

  **Behaviour change in `@autometa/http`.** Before, a placeholder that held a `(` before its `)` was sent as literal text, and so was a `#(` with no `)`. `#(base64(x))` is now a call, and a `#(` that cannot be read is `AM4502`; write `\#(` for text that holds a literal `#(`. A request body that is text or bytes (a string, or the bytes of `gzip`) is now sent as it is, with no JSON encoding and no `content-type` of its own, in the technical steps and in a mapped action's `body`; an object is still sent as JSON.

- 98dde2613: `HTTP.poll` now runs on the retry core it shares with `ensure.eventually` (`pollUntil` from `@autometa/assertions`). Its options, errors and timing are unchanged, and `timeout` and `interval` also accept strings such as `'500ms'`, `'30s'` and `'2m'` (type `Duration`).
- 86550968d: The HTTP `QUERY` method (the safe, idempotent method that carries a request body) is supported. `@autometa/http` adds `"QUERY"` to `HTTPMethod` and a `.query()` verb with the typing, schemas, hooks, retries, ledger records and failure output of the other verbs; the technical steps accept `When I QUERY /path` with the request body steps, and mapped steps accept `request: "QUERY /path"`. `@autometa/openapi` reads OpenAPI 3.2 documents and their `query` operations: they are matched by method and path, generated, and counted by `autometa coverage openapi`. OpenAPI 3.0 and 3.1 specs are read as before, and versions after 3.2 still stop with `AM4403`.
- 366cd9f79: Add `.raw(body)`, which sends exactly the bytes it is given: a string, an `ArrayBuffer`, a typed array or a `Buffer`, with no JSON encoding and no content type of its own (an explicit `.header("content-type", ...)` says what the bytes are), on the fetch and the axios transport alike. It is for sending a malformed or hand-built payload on purpose. An object is refused with AM4106, which points to `.data(...)`. Add `ensure.http.last({ method, path, operationId })` to the HTTP assertions facet, and `lastHttpResponse(filter)` as the plain query behind it: the response of the last call the running scenario made that matches the filter, matched on the method (any case), the route template or the requested path, and the operation id. The ledger keeps the response and the requested path in memory, per scenario, and writes neither into the report. A filter that is empty, matches nothing, or matches a call that got no response fails with AM4107, listing the scenario's exchanges by method, template and status, with any URL masked like the one in an `HTTPStatusError`. Putting `ensure.http` on the suite tree's `ensure` is a separate change.
- 08bc1c0aa: feat(http): record redirect hops and mask by name. The fetch transport now follows redirects itself (at most 10, as fetch does for the method, the body and the credential headers a hop to another origin drops), records each hop on `response.redirects` and in the ledger's record, and shows hops in failed checks, the `capture` attachment and the report ("2 redirects", collapsed). `redirects: "manual"` (on the client, `.redirects("manual")` or one request) returns the 3xx as the response. A chain of more than 10 redirects, or a `Location` that cannot be followed, is `AM4113`.

  `mask` on the HTTP client (and `reporting.mask` in the config) masks headers, query parameters and JSON field paths by name wherever an exchange is recorded: `mask: { headers, query, fields }`, with `*` and `**` in field paths (`**.password`). The signed-URL query parameters (`X-Goog-Signature`, `X-Amz-Signature`, `sig` and the other cloud ones) are masked without being asked. Scopes: the config, then the client, then a rule with `where` (an operationId or `"METHOD /path/{param}"`), then one request's own `mask`; the most specific wins, and `reveal` shows a name a wider scope masks (the config takes none: `AM4115`; the report marks the value "shown by rule"). A declared secret is never revealed. An option that is not valid is `AM4114`.

- 15f6f1e5c: Add `res.expect(...)`, a hard precondition on a response's status. It takes a status (`202`), a status class (`"2xx"`), a reason name (`"Created"`), a comparison (`"<500"`) or a list of these, returns the response when the status matches, and otherwise throws an `HTTPStatusError` (AM4103) with the method, URL and status (masked like the request it holds) and the exchange attached. A status, a class or a list narrows `res.status` and `res.data` on a request typed by `.returns({ ... })`. A response with the wrong status still resolves, so a step that never checks it passes; `.expect` is how it checks. An expectation that is not one fails with AM4104. The HTTP error classes move to their own module and are re-exported unchanged.
- d6408eab9: Add `.returns({ 200: Schema, "4xx": Problem })` to the request builder: it validates each response against the schema for its status (or its status class) and types the result as a union discriminated by `status`, so `res.status === 202` narrows `res.data`. A status-class schema accepts an empty body. Add `.returns<T>()`, the one visible cast, which validates nothing. A request without `.returns` still resolves with `HTTPResponse<unknown>`. `HTTPResponse` gains a second type parameter for its status, defaulting to `StatusCode`, so existing `HTTPResponse<Body>` annotations compile unchanged.

  Deprecated, and still working: the generic on the verbs, `fetchWith` and `poll` (`get<MenuReply>()`), which was a cast, and `.schema(...)`, which `.returns` replaces. `.poll({ until })` now receives the typed response.

- fdcdb4c57: Add `.path({ ... })` for route templates written with `{placeholders}`, as OpenAPI writes them: `http.route("v1/jobs/{jobId}").path({ jobId })`. The values are percent-encoded into the URL, and the request takes the route as its template, which the ledger records. The compiler checks the keys against the route and refuses the verb until every placeholder has a value; a route built at run time fails with AM4101 or AM4102 instead. `.route(...)` segments written with `{braces}` that `.path` never fills now fail at send with AM4101 rather than going out with the braces in the URL.
- a7cb693f1: An HTTP client takes its OpenAPI spec by name. `httpClient({ baseUrl, spec: "cafe" })`, `HTTP.create({ spec: "cafe" })`, `http.withSpec("cafe")` and the `spec` and `specs` of `defineHttpSteps` accept the name the config gives the spec in `openapi.specs`, in place of a spec object. The file is read relative to the project's folder, with the `validate` setting the config gives it, once per process, when the client makes its first call (`await http.resolveSpec()` reads it sooner; `http.getSpecName()` returns the name). A call counts toward the spec's coverage exactly as with a spec object, because both hash the file the same way. A spec object still works.

  A name the config does not have is the new `AM4112`, which lists the specs the config does have and the nearest name; a config with no `openapi.specs` gives the same code with a hint. The name is a plain string for now: generated spec-name types are a later idea. `@autometa/http` reads `@autometa/openapi` for this as an optional peer, so a project that never names a spec loads nothing new.

  `@autometa/openapi` exports `selectConfiguredSpecs` and `loadConfiguredSpec`, the resolution of `openapi.specs` that `autometa coverage openapi`, `autometa generate openapi` and the client now share, with the same messages as before. It no longer lists `@autometa/http` as a dev dependency. `@autometa/project` records the config's `openapi.specs` with the project's folder (`recordProjectRoot(root, specs)`) on every host, before the step files load.

  The shared state `@autometa/project/root` is now at version 2, because it carries `openapi.specs`. Its owner and its readers (`@autometa/http`, `@autometa/playwright-executor`) move together: a process that holds a copy of an older release fails with AM1021 instead of reading a config with no specs.

- a053b01e1: An inline `body` function in a `defineHttpSteps` action is now typed from the anchor's world: `body: ({ args, app }) => ...` gets `args` and `app` without an annotation, as `call`, `path`, `query` and `headers` already did, and a wrong property on `app` is an error. `ActionDef.body` was `unknown | ((ctx) => unknown)`, which TypeScript reduces to `unknown`, so no parameter type reached the function. It is now `BodyTemplate | ((ctx) => unknown)`, where `BodyTemplate` (exported) is a string, number, boolean, `null`, array or object.
- 5b29db86f: In a check, an untagged doc string that is valid JSON is now read as JSON, unless the response body is text (a string from a `text/*` or XML response, D-163): then it is compared as text, so a `text/plain` body `true` still matches an untagged `true`. `Then the response matches:` and `Then the response contains:` (and a mapped check's `#(docString)`) used to compare `true` with the text `true`, so a body that is a boolean, a number or `null` needed `"""json`. Now `true`, `false`, `null`, a number, a quoted string, an object and an array each mean their value with no tag. Text that is not valid JSON is still text, a doc string tagged with another media type (`"""text`) is still text, and a doc string that opens with `{` or `[` still has to be valid JSON. When a doc string read as text fails against a JSON body, the failure now says so and says to tag it `json`; when one read as JSON fails against a text body, it says the body is text and says to tag the doc string `text` or write a JSON string in quotes.

  Request bodies are unchanged: `Given the request body is:` sends an untagged `true` as the text `true`. A feature that tagged a scalar doc string `json` to check a JSON response needs no change and can drop the tag. A feature that checked a text response with an untagged doc string needs no change.

- 8a036353b: Add the Tier 1 technical HTTP step pack (`httpSteps`) and `.with({ http, space, payloadDir, schemas, fields, responsePhrase, name })` on `@autometa/http/steps`, providing Karate-style request draft steps, file payloads (`Given the request body is the file {string}`), saved response chaining (`#(saved.data.field)`), and fuzzy matcher / status / header assertions with pack-private response slot isolation.
- 05e97b012: Add the `@autometa/http/steps` shared engine and Tier 2 mapped business steps (`defineHttpSteps`, `httpOutcomeSteps`, `statusCodeParam`, `HttpStepsError`), D-37 fuzzy and property-aware `is.*` matchers (`ignored`, `present`, `absent`, `optional`, `nullable`, `arrayOf`, `schema`, `toBeUUID`, `toBeEmail`, `toBeURL`, `toBeJSON` and `is.not.*`), internal seam `@autometa/suite-tree/internal`, soft failure and fixture resolution helpers on the internal step context, and Standard Schema v1 / OpenAPI spec helpers (`HTTP.getSpec()`, `HTTP.template()`) on `@autometa/http`.

  **Breaking change in `@autometa/suite-tree` (`AM2529`).** Every `response(phrase)` slot in one node chain (across nodes and attached step packs) must now have a unique phrase, even when `@autometa/http/steps` or `httpOutcomeSteps` is not attached. Existing suites that reuse the same `response("Order")` phrase on two differently named slots (`created: response("Order")`, `lookedUp: response("Order")`) now throw `AM2529` at declaration time: give each distinct slot its own phrase (`"Create Order"` vs `"Look Up Order"`). Redeclaring the same slot name with the same phrase on a descendant node, or re-attaching the same pack instance on a descendant, remains valid.

- 0c7157b45: Attach an OpenAPI spec to an HTTP client and name the operation of each ledger record. `HTTP.create({ spec })` and `http.withSpec(spec)` give a client a spec (derived clients inherit it), and the ledger fills `spec`, `specHash`, `template`, `operationId` and `match` (`matched`, or `undocumented` when the spec has no such operation) in each exchange record, plus `ambiguous: true` when the match needed the tie-break between templates. A record still never holds the path that was requested, only the spec's template. Plugins see the spec as `exchange.spec`. `@autometa/http` takes any `HttpSpec` (`name`, `hash`, `match(method, path)`); it does not depend on `@autometa/openapi`.

  `@autometa/openapi`: a spec handle (`loadSpec`, `createSpec`) gains `match(method, path)`, and `createMatcher(operations, servers)` is exported. It matches a method and a path relative to the client's base URL: concrete paths first, then the template with the fewest parameter segments, then the longest literal prefix; the first `servers` path prefix is stripped; a query string is ignored.

- 8ee6e82c2: `#null` and `#notpresent` work as the whole value of any field of a request: `#null` is sent as `null`, and `#notpresent` leaves the field out of an object, or the element out of an array. `\#null` and `\#notpresent` are those words as text, and `#fff` or `#nullable` are text like any other. They are read in a JSON doc string and a `.json` payload file (a text body is sent as written), and in a mapped step's `body`, `path`, `query` and `headers` templates and step tables, once, where they are written: each becomes a value of its own (`null`, or "not there") and no text is read again, so what a placeholder makes (an argument, an environment value) and a quoted `"#null"` stay text. A step table is read once for the whole step: a column type of your own runs once for each cell, and code that is handed the table sees `null` for `#null` and no key for `#notpresent`. A function in a placeholder (`functions`) can leave a field out by answering with `absent`, which `@autometa/http/steps` (and `@autometa/autometa/http/steps`) exports. A mapped step's table column typed `json` (`table.types`) now reads its cells by the same rule as every `json` column: `#null`, `#notpresent`, a JSON value, or else the text as written. A bare word such as `latte` is the text and no longer `AM4505`; an object, array or quoted string that is not valid JSON still is.

  New technical step `Given the request body is the file {string} with:` takes a two-column table of paths and values, applied in order to the file once its placeholders are filled in, so one payload file serves many cases. A value is read as `#null`, `#notpresent`, a whole placeholder (which keeps its type), a JSON number, `true`, `false`, a JSON string in double quotes, an object or an array, or else as the text as written. A value that is an object, an array or a quoted string and is not valid JSON is `AM4505`.

  `@autometa/gherkin` adds a built-in table column type `json` with the same cell rule: `tableOf({ drink: "json" })`. The row's key is optional and its type is `unknown`, because a cell of `#notpresent` leaves the key out of the row, and a cell that is an object, an array or a quoted string and is not valid JSON is `AM2305`. A runner that registers a parameter type called `json` reads the cells itself. `@autometa/gherkin` also exports `absent`, `isAbsent`, `nullMarker`, `isNullMarker`, `readJsonCell`, `parseJsonCell`, `readMarker` and `plainValue`, which the HTTP steps share, so a suite needs no words of its own for "missing" or "blank". `@autometa/http` now depends on `@autometa/gherkin`, which it already reached through `@autometa/assertions`.

- 7a3849cc2: feat(cli): `autometa steps` imports step files in introspection mode, and review fixes

  - `autometa steps` loads the project in introspection mode, as the `run` preflight does: importing a step file cannot connect, spawn, listen or write outside the temp and cache folders. What a file did is a warning (AM1101 to AM1105) in the report, printed as in the preflight; `--strict` exits 4 on them. A file stopped half-way is listed under "Not checked" (JSON: `unchecked`), and the undefined steps it may define are left out. A file that throws, or calls a guarded API (AM1108), exits 3 and the message names the file and what it threw.
  - `@autometa/http` refuses to send a request while a project is being imported (AM1108), the first caller of `guardIntrospection`'s contract.
  - A step file that fails on a module only the runner resolves (a Vite alias, a runner-mapped path) gets an AM1109 detail saying that Autometa imports step files with jiti, not through the runner.
  - A feature glob that matches no file now selects nothing instead of the whole project (`autometa steps`, the preflight and the manifest).
  - Warnings in the `steps` text report show the definition's file and line (AM2106 and the other plan warnings).
  - The loader (`importIntrospected`) now collects unhandled rejections raised while a file is imported, and in the tick after, as that file's findings (AM1108 for a guard refusal, else AM1109) instead of letting Node end the process, then restores the previous listeners. An unawaited `http.poll()` or any async function that calls the guard is covered.

- 7d190df36: Add `unique` and `run` to the world, and `#(unique)` and `#(uniqueInt)` to HTTP placeholders.

  - `unique.int(name?)` and `unique.id(name?)` make values no other call of the run makes, across all of its workers. An id is `<run>-<worker>-<proc>-<n>`, where `proc` is a short random text chosen once for each process, so ids never collide, even when a host starts a worker again under its old number. An integer is from 1 to 2147483646, taken from a stretch of the run's circle that belongs to the worker. Integers never collide inside a run on the standalone runtime; on Vitest, Jest and Playwright a process cannot know its worker number is new, so it starts at a random place of its stretch and a collision is very unlikely, not impossible. Two runs going at once can also draw the same integer, rarely, and the how-to says how rarely. A name gives the same value for the rest of the scenario and a new one in the next. A range that is used up is `AM2536`.
  - `run.id` is the id of the run, shared with every worker and written as the `id` of `testRunStarted` in the Messages stream, and `run.worker` is the worker's number (`0` with no workers). `autometa run` makes the id (or takes `AUTOMETA_RUN_ID`) and hands it to workers and native runners; the Vitest plugin and the Playwright loader's `register` entry share one from their own process. A bad `AUTOMETA_RUN_ID` or `AUTOMETA_WORKER` is `AM2537`.
  - `unique` and `run` are reserved world names: a fixture of either name is `AM2511`. In HTTP steps `unique` and `uniqueInt` are reserved placeholder roots, so a pack cannot declare them as functions, arguments or saved responses.
  - A worker the standalone runtime starts to replace one that ended gets a new number, so it cannot repeat a value.
  - `sharedState` takes a `{ lifetime: "process" }` option for state that must outlive a sandbox (a Jest worker's second test file). It keeps the same version and AM1021 checks, on a process-wide anchor. The counts behind `unique` use it.

### Patch Changes

- 3142b5a80: Preserve literal technical request paths and absolute URL targets, retain customized pack client types and distinct default response phrases, and normalize file error paths on Windows.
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

- b0c03b209: Removes `@autometa/phrases`, `@autometa/datetime`, `@autometa/bind-decorator` and `@autometa/asserters` from 1.0.

  The first three were re-exported by `@autometa/autometa`, and `asserters` served only `datetime` and `phrases`. 1.0 teaches none of them, so `@autometa/autometa` no longer exports what they exported (`Dates`, `Time`, `convertPhrase`, `Bind` and the rest of their names from the root) and the `@autometa/autometa/phrases`, `@autometa/autometa/datetime` and `@autometa/autometa/bind` subpaths are gone. The packages stay on npm at their last versions; a project that lists one keeps installing it.

  [Packages that are gone in 1.0](https://bendat.github.io/autometa/docs/migrating/from-autometa-v0#packages-that-are-gone-in-10) says what to use instead of each, with before and after examples: a plain function or a parameter type for phrases, `Date` or your date library with `toBeWithin`, `toBeBefore` and `toBeAfter` on `ensure` for dates, an arrow-function property for `@Bind`, and `ensure` for the asserters.

  `@autometa/http` only has a doc comment reworded: `statusCodeParam` no longer names `@autometa/phrases` as its origin.

- 1d0133ea7: The query string of a base URL is sent. It was dropped, so `with({ baseUrl: signedUrl })` and `url(signedUrl)` called
  the address without its signature. Parameters added with `.param(...)` follow it.
- 0bc2dcc7c: A failing check, a `capture` attachment and the request and response an `HTTPError` holds now mask credential headers by their name, not only the values the env declares secret. `authorization` and `proxy-authorization` keep their scheme (`Bearer ‹masked›`), `x-api-key` and `api-key` show `‹masked›`, and `cookie` and `set-cookie` keep the cookie names with the values masked. The names are matched whatever their case. A value registered with `registerSecrets` or declared `.secret()` still shows its own name (`Bearer ‹BARISTA_TOKEN›`). A bearer token that a fixture got from a sign-in used to be printed in full.
- 7b6311518: An empty response body under a status-class schema (`.returns({ "4xx": ... })`) is now `undefined`, as the type says, not `null`. The transport still reports `null`, and a schema for one status still validates an empty body.
- 6df2d461b: The README of `@autometa/http` links the two new HTTP how-to pages, "Map business phrases to HTTP calls" and "Technical HTTP steps", in place of the one page they replace. The old address redirects to the mapped steps page.
- 212793aa2: A retried or repeated scenario starts each attempt with an empty HTTP ledger. `scenarioExchanges()`, `lastHttpResponse(...)` and `ensure.http.last(...)` read the calls of the attempt that is running: before, they also returned the calls of earlier attempts of the same scenario, so a second attempt could match the first attempt's response. The report and OpenAPI coverage are unchanged, and still hold the calls of every attempt. The executor's attachment context gains an optional `attempt` (one object for each attempt) that the ledger keys on; a runner that does not set it keeps the ledger per scenario, as before.

  `ExecutorRuntime` is documented for host authors: `currentTestName()`, `skipCurrentTest()` and `reportOutcome()` are called inside the test's own async context, so a runtime that runs tests at the same time answers from that context. A test pins it.

- 99d2eaabc: Trimming the slashes of a route, a base URL or a path no longer uses a regex, which took time quadratic in a long run of `/` in the middle of a value. The result is the same. A run of 100,000 slashes now finishes at once.
- 115dbd20a: A failed check in a mapped HTTP step (`@autometa/http/steps`) is now an `EnsureError` from `@autometa/assertions`, the class every other failed assertion throws. `MappedCheckError` extends it and keeps its message, so `instanceof EnsureError` and the reporters treat a mapped failure like any other, and the error carries the response status as `actual`.
- 73bc0adbe: A failed check no longer prints, in `Expected:`, `Received:` or its diff, a value that a `mask` hides by field or header
  name, including what the check expected there when nothing was received. Both sides show `‹masked›`, and when that value is what differed the failure says so without it
  (`a masked field differs: $.token`). This covers body, message, attribute and header checks, base64 under `data` or
  `data_base64`, and the failures of a mapped check's own `check` function. A failure held inside another (`ensure.eventually`, `ensure.all`, `toThrow`, an error's `cause`) is masked the same way. A table column is masked by the field its heading reads, so `Access Token` follows `accessToken`. A value expected under a name a mask could reach from anywhere in a body is also taken out of the finished words, so some such values now read `‹masked›` where the compared field was not the masked one.
- 4ea88795e: More credentials are masked by default: the query parameters `upload_id` (a resumable upload's session id), `access_token`, and CloudFront's `Signature` and `Policy` join the signed-URL names, matched without regard to case. A URL in a `Location`, `Content-Location`, `Link` or `Refresh` response header is masked by the same names, in the capture attachment, the ledger's redirect hops, failure output and the response an error holds. Nothing that was masked is shown now; the response the test receives is unchanged. A `reveal` still shows a built-in name for one request.
- a7c662117: `.path({ ... })` refuses a value that would make a whole URL segment `.` or `..` (or `%2e` in either case), with AM4108, instead of sending a request that a URL resolves to a parent path. `jobs/{id}` is checked as `jobs` and `{id}`; `a.b`, `..a` and `v1.2` are still sent.
- c2340f7cc: The error for a response body that is not JSON, thrown when plain text responses are off, now quotes the start of the body as plain text. It no longer colours it with `cli-highlight`: an exception message goes to reports, JSON documents and logs, where the colour codes showed as escape sequences. `cli-highlight` is no longer a dependency of `@autometa/http`, which also takes about 100 ms off the time `@autometa/http` takes to load.
- 4de963837: An `HTTPError` from a client built without `httpClient(...)` no longer carries the raw request and response. Its message, request, response and cause are masked by name as the runner's are: the built-in credential headers and signed-URL parameters, the config's `reporting.mask`, the client's and the request's `mask`, and no `user:pass@` in any URL. The value of a masked query parameter written into `baseUrl`, as in a signed URL, is hidden where a cause repeats it, and so is a masked value of a body given as text, bytes or base64. A masked value is searched for as it is, URI-encoded and JSON-escaped. A cause that repeats a masked value is held as an `Error` with its name, message, stack, system codes and causes, masked; a cause that holds nothing secret is the value that was thrown. Read a raw value from what you sent, or from the response a call returned: the error does not keep it.

  With the runner too: userinfo no longer shows in an error or a recorded URL, a cause that repeats a secret is masked, a field a `mask` names is masked in a body that is a class instance, a body that refers to itself no longer keeps a way back to its unmasked original, a declared secret in a `URLSearchParams` or `FormData` body is masked, and a `Blob` or a stream is held as a description (`‹omitted: stream›`), never its content. A streamed response body that a call throws on, or retries past, is cancelled.

- 109c32fec: A failing technical HTTP step's `Step definition` frame names the step that matched. The built `@autometa/http/steps` entry carried source maps that were off by a few dozen lines, so the frame pointed at a neighbouring `Then`; the package now builds without Rollup's tree-shaking pass, which wrote them wrongly.
- b124a885e: The HTTP steps declare the table and the doc string they read, as suite-tree steps now must: `the headers are:`, `the query parameters are:`, `the request body is:`, `the response matches:`, `the response contains:`, and every mapped action and check. Each is optional, so a step that needs one and finds none still fails with its own `AM4505`. A doc string on the world is read as its `content` and `contentType`. Nothing changes for a feature.
- 5c55049a3: A request that gets no response now fails with `GET <URL> failed: <reason>` (for example `connect ECONNREFUSED`, `getaddrinfo ENOTFOUND host`, or `the request was aborted`) instead of `Failed to execute HTTP request`. `HTTPTransportError` exposes `method` and `url`, and keeps the original error as `cause`. Secrets are masked as elsewhere in the package, and a URL's userinfo is never shown.
- 19ea2eb19: An unknown key given to `pack.with(...)` on a pack from `defineHttpSteps` is refused at the line that makes the copy, not the line that defined the pack. The AM4501 message names the calling file and line, as the tier-1 `httpSteps.with(...)` refusal already did. The steps the copy registers keep the definition's source, where the mapping is written.
- 8be7c3be0: A step of a `defineHttpSteps(...)` mapping is now located in your mapping file, at the line of the `defineHttpSteps(` call. It was a line of `@autometa/http`, the same one for every mapped step, so `autometa steps` (AM2102, AM2107), the step definitions the executor reports and the failure of a check all named the package and not your file. The `mapped in …` location of a failed check and the location in front of an `AM43xx` / `AM45xx` message also named the package, rather than your file, when `@autometa/http` was an installed copy or a split `dist/chunk-*` file, because the frames were skipped by their path text; they are now judged by the owning package's name, as the other call sites are. The path is relative to the project root, with `/`, worked out when a message is built: a host imports step files before the tree knows the project, so `@autometa/project` now records the root (shared state `@autometa/project/root`) before it imports them, in `featureEntry`, `featureEntrySync` and `loadProject`. `captureCallSite` in `@autometa/scopes` takes a `through` option (package names whose files are skipped, source or built), and `@autometa/suite-tree/internal` gains `captureSourceOutside` and `withStepSource` for a library that registers steps on a project's behalf.
- e33352c35: Use neutral example names in the examples quoted by two error messages.
- 71334e0a8: The public API now explains itself in the editor: every export and public member of these packages has a summary, functions and the methods you call have an example that is type-checked against the source, and options say what they default to. Comments that described the behaviour wrongly are corrected. Comments only: nothing behaves differently.
- Updated dependencies [d0dda18f2]
- Updated dependencies [98dde2613]
- Updated dependencies [d30c3f7f4]
- Updated dependencies [f84db2961]
- Updated dependencies [6a931e738]
- Updated dependencies [18421bcad]
- Updated dependencies [c07379348]
- Updated dependencies [5b1e84a01]
- Updated dependencies [c97b071b9]
- Updated dependencies [2400eb6a4]
- Updated dependencies [8c26bb0f5]
- Updated dependencies [9088798f6]
- Updated dependencies [89999cbd2]
- Updated dependencies [805ddf77d]
- Updated dependencies [7b863ac9b]
- Updated dependencies [8782b3eba]
- Updated dependencies [15e4d84f5]
- Updated dependencies [5d7ccb7d4]
- Updated dependencies [15e4d84f5]
- Updated dependencies [15e4d84f5]
- Updated dependencies [0c8261b34]
- Updated dependencies [897d8a142]
- Updated dependencies [8ededb1ed]
- Updated dependencies [1dde2163b]
- Updated dependencies [ae0dfe1bb]
- Updated dependencies [635f00897]
- Updated dependencies [8b7d92250]
- Updated dependencies [5ff19521b]
- Updated dependencies [3fa9189a2]
- Updated dependencies [feb820939]
- Updated dependencies [53f5350f6]
- Updated dependencies [f5f29a25b]
- Updated dependencies [d118451fe]
- Updated dependencies [4fe044d3b]
- Updated dependencies [d56664af4]
- Updated dependencies [834e85810]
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
- Updated dependencies [fc546dd78]
- Updated dependencies [86550968d]
- Updated dependencies [08bc1c0aa]
- Updated dependencies [a7cb693f1]
- Updated dependencies [05e97b012]
- Updated dependencies [62390c4bd]
- Updated dependencies [8be7c3be0]
- Updated dependencies [84b0c3801]
- Updated dependencies [5faaab289]
- Updated dependencies [e33352c35]
- Updated dependencies [dc873234c]
- Updated dependencies [5df1a4541]
- Updated dependencies [606deadc7]
- Updated dependencies [7e0398b88]
- Updated dependencies [a717edd15]
- Updated dependencies [6956ac7e2]
- Updated dependencies [e6f5e895e]
- Updated dependencies [f20e35063]
- Updated dependencies [4402c7a3b]
- Updated dependencies [bcf76a3f1]
- Updated dependencies [31f8873a8]
- Updated dependencies [7fe229953]
- Updated dependencies [9248b0ddb]
- Updated dependencies [4c2efd592]
- Updated dependencies [1688317d4]
- Updated dependencies [0c7157b45]
- Updated dependencies [4824843dd]
- Updated dependencies [51eddd9f1]
- Updated dependencies [521a6576d]
- Updated dependencies [348cccd34]
- Updated dependencies [a17067b94]
- Updated dependencies [e6b5f88c7]
- Updated dependencies [bce4f5bbe]
- Updated dependencies [a9d0fde20]
- Updated dependencies [9b341eb21]
- Updated dependencies [52ebafc0b]
- Updated dependencies [8ee6e82c2]
- Updated dependencies [7947b8a49]
- Updated dependencies [523a84ffd]
- Updated dependencies [dc81f1cfa]
- Updated dependencies [7fceebdc9]
- Updated dependencies [ae3b5d3ee]
- Updated dependencies [c5b0b06fe]
- Updated dependencies [d85bc5a91]
- Updated dependencies [1b12183df]
- Updated dependencies [539341a9c]
- Updated dependencies [72c70b867]
- Updated dependencies [f6a6af76b]
- Updated dependencies [202ccae63]
- Updated dependencies [1b016528f]
- Updated dependencies [9a4243fea]
- Updated dependencies [6eec473b8]
- Updated dependencies [8344526ba]
- Updated dependencies [933181947]
- Updated dependencies [46ffc2386]
- Updated dependencies [78db7cef9]
- Updated dependencies [8b7d92250]
- Updated dependencies [01d1c0d5d]
- Updated dependencies [2e3f517a5]
- Updated dependencies [f4d60ecee]
- Updated dependencies [d7cdcd93c]
- Updated dependencies [bf773cb59]
- Updated dependencies [aac3390bd]
- Updated dependencies [a8db0974c]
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
- Updated dependencies [71334e0a8]
- Updated dependencies [09aae0fa0]
- Updated dependencies [eba2474dc]
- Updated dependencies [7d190df36]
- Updated dependencies [041df415d]
- Updated dependencies [a70fb8723]
- Updated dependencies [5289b99c1]
- Updated dependencies [62a17415d]
- Updated dependencies [e7ac67526]
  - @autometa/assertions@1.0.0-rc.7
  - @autometa/suite-tree@1.0.0-rc.0
  - @autometa/env@1.0.0-rc.0
  - @autometa/errors@1.0.0-rc.3
  - @autometa/gherkin@1.0.0-rc.3
  - @autometa/openapi@1.0.0-rc.0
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
