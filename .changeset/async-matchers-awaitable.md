---
"@autometa/assertions": minor
"@autometa/suite-tree": minor
---

An asynchronous custom matcher can be awaited. `await ensure(order).toBeStored()` waits for the verdict and fails
at that line; before, it returned at once and the failure was reported when the step ended. One that is not awaited
is still waited for by the step, as before, and an awaited failure is reported once.

The types follow the matcher: when `check` returns a promise, the method returns a promise of the chain, so
chain on the awaited value (`(await ensure(id).toBeStored()).toStartWith("o-")`). Code that chained straight
after an asynchronous matcher no longer type-checks. Synchronous matchers are unchanged.

A matcher's definition also exposes `check` in its type, so one matcher can compose another.
