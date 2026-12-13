---
"@autometa/assertions": minor
"@autometa/suite-tree": patch
---

A failed assertion's message says each thing once. The matcher call and its verdict are on two lines, then one blank line, then `Expected:` and `Received:` on consecutive lines. A diff is added for an object or an array, and for a value that prints on several lines, but not for two single-line scalars, so `ensure(201).toBe(200)` no longer repeats the values in a diff. The `Matcher:` line is added only when the first line does not already name the matcher, so it no longer repeats `toBe` or the `ensure.eventually` name. `EnsureError`'s `matcher`, `expected` and `actual` are unchanged. The layout changed, so a test that matches a whole failure message must be updated; a test that matches its parts is not affected.
