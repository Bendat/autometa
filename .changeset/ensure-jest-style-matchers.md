---
"@autometa/assertions": minor
---

Add `toMatchObject`, `toHaveProperty(path, value?)`, string `toMatch(regex | substring)`, `toContain`, `toThrow(matcher?)` and an async `rejects.toThrow(matcher?)` to `ensure(...)`, all supporting `.not`, labels and plugin-level negation. Equality matchers (`toBe`) now accept the widened primitive of the received type (`"a" | "b"` accepts any `string`, a numeric literal union accepts any `number`) while still type-checking object types, and `toBeTruthy()` now narrows away falsy members of the value type.
