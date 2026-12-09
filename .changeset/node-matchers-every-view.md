---
"@autometa/suite-tree": minor
---

fix(suite-tree): a node's matchers work under every view of the world's `ensure`. They are handed to the assertions package with `extendEnsure`, so `each`, `map`, `pluck`, `prop`, `resolves`, `ensure.eventually` and `ensure.soft.eventually` run them as built-ins, and a node matcher that shadows a built-in (a case-insensitive `toEqual`, say) is the one `await ensure(promise).resolves.toEqual(...)` runs. (`rejects` has only `toThrow`, as before.)

An `ensure.all` block inside a soft node is the innermost scope: it throws its own aggregate, which the step may catch, where before its checks went to the step's scope and the block returned. An asynchronous node matcher belongs to the block it started in: an async block waits for its verdict and lists a late failure with the others, so a failure no longer disappears when the block also fails synchronously. A block with a synchronous callback that started an asynchronous matcher returns a promise to await (a step that does not await it fails with `AM5001`).
