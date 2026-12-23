---
"@autometa/assertions": major
---

`toStrictEqual` now compares what objects are made from, as Jest's does and as its failure message already said: a class instance no longer equals a plain object with the same fields, or an instance of another class, at any depth (nested properties, array items, `Map` and `Set` members). This holds under `.not`, `ensure.soft`, `ensure.all`, `resolves` and `ensure.eventually`. A check that relied on the loose comparison now fails: use `toEqual` to compare fields only, or build the expected value from the same class. `undefined` properties and holes in arrays were already told apart, and still are.
