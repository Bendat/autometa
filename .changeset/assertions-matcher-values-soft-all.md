---
"@autometa/assertions": minor
---

Add `is.*` matcher values with Jest's names and meanings (`is.any`, `is.anything`, `is.objectContaining`, `is.arrayContaining`, `is.stringContaining`, `is.stringMatching`, `is.closeTo` and the `is.not.*` inverses). They work inside `toEqual`, `toStrictEqual`, `toMatchObject`, `toContainEqual` and `toHaveProperty(path, value)` at any depth, are typed, and print readably in failure diffs. Add `ensure.soft(subject)`, which collects failures instead of throwing, and `ensure.all(callback)`, a sync or async block that collects every failed assertion and throws one `EnsureAggregateError` with a structured `failures` list. `DeepExpected<T>` and `DeepPartialExpected<T>` opt in to type-checking an expected shape against the subject. `EnsureError` now carries its `label`. Hard `ensure(x)` stays the default and nothing existing changes.
