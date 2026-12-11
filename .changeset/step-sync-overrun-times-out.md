---
"@autometa/executor": patch
---

A step or an executor hook whose handler never awaits now times out when it finishes over its `timeout`. Before, a synchronous loop that ran past the limit and then returned still passed, because its promise settles in a microtask, before the timer can fire. The handler's outcome is now checked against the clock when it settles, and a step or hook that finished over its limit fails with the same `ExecutionTimeoutError` an async one gets, naming it and its limit. Steps and hooks that finish inside their limit, and those without a limit, are unchanged.
