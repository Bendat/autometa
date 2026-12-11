---
"@autometa/executor": patch
---

A step whose handler never awaits now times out when it finishes over its `timeout`. Before, a synchronous loop that ran past the limit and then returned still passed, because its result settled before the timer fired. The step now reads the clock again when the handler settles and fails with the same `ExecutionTimeoutError` an async step gets, naming the step and its limit. Steps that finish inside their limit, and steps without a limit, are unchanged.
