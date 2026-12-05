---
"@autometa/http": minor
"@autometa/openapi": minor
---

Attach an OpenAPI spec to an HTTP client and name the operation of each ledger record. `HTTP.create({ spec })` and `http.withSpec(spec)` give a client a spec (derived clients inherit it), and the ledger fills `spec`, `specHash`, `template`, `operationId` and `match` (`matched`, or `undocumented` when the spec has no such operation) in each exchange record, plus `ambiguous: true` when the match needed the tie-break between templates. A record still never holds the path that was requested, only the spec's template. Plugins see the spec as `exchange.spec`. `@autometa/http` takes any `HttpSpec` (`name`, `hash`, `match(method, path)`); it does not depend on `@autometa/openapi`.

`@autometa/openapi`: a spec handle (`loadSpec`, `createSpec`) gains `match(method, path)`, and `createMatcher(operations, servers)` is exported. It matches a method and a path relative to the client's base URL: concrete paths first, then the template with the fewest parameter segments, then the longest literal prefix; the first `servers` path prefix is stripped; a query string is ignored.
