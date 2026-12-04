---
"@autometa/http": minor
---

Add `HTTP.poll({ until, interval, timeout | attempts })` to re-send a request until a predicate on the response passes, throwing `HTTPPollTimeoutError` (with the last response attached) when the budget is exhausted. Add an optional `backoff` (`"fixed" | "linear" | "exponential"`) to `retry(...)`; the default remains linear, so existing behaviour is unchanged.
