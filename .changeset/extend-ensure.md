---
"@autometa/assertions": minor
---

feat(assertions): `extendEnsure(extension)` adds matchers to `ensure`, and `insideAll()` says whether an `ensure.all` block is running. The extension's matchers are methods of every chain the returned `ensure` makes: `.not`, `ensure.soft`, `ensure.all`, `each`, `map`, `pluck`, `prop`, `resolves` and `ensure.eventually` (with its soft form) carry them as built-ins do, and a matcher with a built-in's name replaces it in all of them. A matcher is `(subject, { isNot, label }, ...args) => void | Promise`, fails by throwing an `EnsureError` and honours `isNot` itself. Types are not extended (the host adds them).

A matcher may be asynchronous. Its verdict belongs to the `ensure.all` block the chain was made in, and the block waits for it before it reports, so a failure that arrives late is listed with the rest. Under `resolves` and `eventually` the call waits for it. Outside a block it goes to the extension's `track` function, or, with none, the call throws a `TypeError` that names the fix. Additive: nothing changes for code that does not call `extendEnsure`.

One behaviour to know: an `ensure.all` block with a synchronous callback returns a promise (instead of its value) only when an asynchronous custom matcher started in it. That promise is tracked like `resolves` is, so a step that does not await it fails with `AM5001`.

A verdict that crashes (rejects with an error that is not an assertion failure) is rethrown by the block it belongs to, whenever it settled; a chain a view (`resolves`, `ensure.eventually`) returned is an ordinary chain, so an asynchronous matcher called on it is tracked like any other.

An asynchronous custom matcher in the callback of `toSatisfyAll` or `toSatisfyAny`, which need each element's verdict before the next, throws a `TypeError` (the callback may not return a promise either), instead of every element reading as a pass.

A soft chain (`ensure.soft`) that is not inside a block records an asynchronous verdict's failure into the step's collection, in the place the call had, and the host waits for it, so synchronous and asynchronous soft failures are listed together in call order. The same order holds in blocks.

`extendEnsure` refuses a matcher named like a member of the chain the engine uses itself (`not`, `value`, `tap`, `resolves`, `then`, and internals such as `fail` and `state`) with a `MatcherDefinitionError` (`AM5002`), where such a matcher used to overwrite the engine's own method. `reservedMatcherNames()` and `isReservedMatcherName(name)` return the list, read from the chain. Replacing a built-in matcher stays allowed. The `resolves` and `eventually` views now offer only public matchers (`to...`) and the extension's. `ensure.soft.readable(subject)` is a soft chain whose `.value` is readable, carried through `.not`, matchers, `resolves` and `rejects`.
