---
"@autometa/http": major
"@autometa/autometa": major
---

Remove the old HTTP assertion API, with no alias and no deprecation. The HTTP matchers are now `defineMatcher` values that `httpClient()` brings (see `http-matchers-brought`), so these have no caller left:

- `ensureHttp(response, options)`, and its chain type `HttpEnsureChain`. Use `ensure(response).toHaveStatus(...)`, `toHaveHeader`, `toBeCacheable` and `toHaveCorrelationId` on a node with `httpClient()`, or with `...httpMatchers` in its `assertions.matchers`.
- `ensureHttp(res, { negated: true })` and `ensure.not.http(res)`: use `ensure(res).not`.
- `ensure.http(res)`, and `httpAssertionsPlugin()` with its facet type `HttpAssertionsFacet`: `ensure(res)` needs no plugin to register.
- `StatusExpectation`: use `ExpectedStatus`. The expectation is the grammar of `res.expect(...)`, so the range `[200, 299]` is now "either of these two statuses"; write `"2xx"` or `">=200"` for a range, and a comparison or a class in place of `{ min, max }` or a predicate.
- `fromHttpResponse(res)` and `fromFetchResponse(res, data)`: pass the response itself. `HttpResponseLike` takes an `HTTPResponse`, a fetch `Response` or an axios response.

`ensure.http.last(filter)` is unchanged, on a node with `httpClient()`. `lastHttpResponse`, `HttpExchangeFilter`, `scenarioExchanges`, `HttpResponseLike`, `HeaderExpectation`, `CacheControlExpectation` and `ExpectedStatus` stay. The migration guide has the table of rows, in its section on HTTP assertions.
