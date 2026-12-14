---
"@autometa/suite-tree": major
---

fix(suite-tree): the world's `ensure` and `is` are the `@autometa/assertions` engine, extended with the node's matchers and the node's assertion mode. The executor's second assertion engine (its own `toBe`/`toEqual` chain, equality, error class and failure text) is deleted, so there is one `ensure`.

**What a step gains.** `ensure(x)` on the world is the full chain: `.not`, every built-in matcher (`toBeGreaterThan`, `toHaveLength`, `toStartWith`, `toMatchTable`, ...), `resolves` and `rejects`, with diffs. `ensure.soft(x)`, `ensure.all(() => ...)` and `ensure.eventually(...)` are there too. `is` carries the package's matcher values (`is.objectContaining`, `is.any`, `is.closeTo`, ...) beside the node's own. A matcher the node declared with `defineMatcher` is a method of every chain, `.not` included, and a value on `is`; `ensure.soft(x).toBeOnTheMenu()` and `ensure.all` collect it like a built-in. The types follow: `WorldOf<typeof node>['ensure']` shows the node's matchers, and an unknown matcher is a compile error. A node's `assertions: { mode: "soft" }` makes the world's `ensure` soft.

**Behaviour changes, so this is a major bump of the package** (it is internal and reached through `@autometa/autometa`, but the failure shapes are visible in reports):

- **Failure class and text.** A failed assertion on the world is an `EnsureError` of `@autometa/assertions` (name `EnsureError`, with `matcher`, `actual`, `expected`), not a private `AssertionError`, so `error instanceof EnsureError` works for the world's `ensure` and the imported one alike. The message is the assertions package's, with the matcher call, `Expected:`, `Received:` and a diff, instead of `expected 2 to be 3`. A node matcher's failure reads `expect(received).toBeEven()`, `Expected value to pass toBeEven()`, `Received: 3`, `Matcher: toBeEven`.
- **Soft nodes.** A soft node's step or hook now fails with the package's `EnsureAggregateError` (`2 assertions failed`, each failure numbered, with its diff) instead of a plain error listing `expected ...` lines, and a failure of the step's own (a thrown error) is listed beside the collected ones as `ensure.all` does, where before it replaced them. Only the node's own `ensure` is soft: the imported `ensure` stays hard in a soft node.
- **Key presence in `toEqual`.** `toEqual` follows the assertions package (Jest's rule): a property that is `undefined` equals a missing one, and a hole in a sparse array equals `undefined`. The old world `toEqual` compared key counts, so `{ a: 1 }` did not equal `{ a: 1, b: undefined }`. Use `toStrictEqual` for the strict comparison.
- **`is.<matcher>` in a diff** prints as `is.toBeEven()`.
- **Declarations.** A matcher cannot be named like a member of every chain (`not`, `value`, `tap`, `map`, `each`, `pluck`, `prop`, `rejects`, `resolves`, `then`) and a facet cannot be named like a member of `ensure` (`soft`, `all`, `eventually`, `not`): `AM2502` at declaration. A matcher that takes the name of a built-in matcher shadows it on that node.
- `@autometa/assertions` moves from a dev dependency to a dependency of `@autometa/suite-tree`.
