---
"@autometa/http": minor
---

Add `.returns({ 200: Schema, "4xx": Problem })` to the request builder: it validates each response against the schema for its status (or its status class) and types the result as a union discriminated by `status`, so `res.status === 202` narrows `res.data`. A status-class schema accepts an empty body. Add `.returns<T>()`, the one visible cast, which validates nothing. A request without `.returns` still resolves with `HTTPResponse<unknown>`. `HTTPResponse` gains a second type parameter for its status, defaulting to `StatusCode`, so existing `HTTPResponse<Body>` annotations compile unchanged.

Deprecated, and still working: the generic on the verbs, `fetchWith` and `poll` (`get<MenuReply>()`), which was a cast, and `.schema(...)`, which `.returns` replaces. `.poll({ until })` now receives the typed response.
