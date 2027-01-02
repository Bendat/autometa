---
"@autometa/assertions": minor
"@autometa/suite-tree": minor
---

An asynchronous custom matcher can be awaited. `await ensure(order).toBeStored()` waits for the verdict and fails
at that line; before, it returned at once and the failure was reported when the step ended. One that is not awaited
is still waited for by the step, as before, and an awaited failure is reported once.

Nothing that compiled stops compiling: the chain is still chained on as before. Every link after an asynchronous
matcher can also be awaited, and `await ensure(order).toBeStored().toBe(order)` waits for `toBeStored`. A chain of
synchronous matchers is unchanged, and is not thenable.

A matcher's definition also exposes `check` in its type, so one matcher can compose another.
