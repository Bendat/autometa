---
"@autometa/http": patch
"@autometa/executor": patch
---

A retried or repeated scenario starts each attempt with an empty HTTP ledger. `scenarioExchanges()`, `lastHttpResponse(...)` and `ensure.http.last(...)` read the calls of the attempt that is running: before, they also returned the calls of earlier attempts of the same scenario, so a second attempt could match the first attempt's response. The report and OpenAPI coverage are unchanged, and still hold the calls of every attempt. The executor's attachment context gains an optional `attempt` (one object for each attempt) that the ledger keys on; a runner that does not set it keeps the ledger per scenario, as before.

`ExecutorRuntime` is documented for host authors: `currentTestName()`, `skipCurrentTest()` and `reportOutcome()` are called inside the test's own async context, so a runtime that runs tests at the same time answers from that context. A test pins it.
