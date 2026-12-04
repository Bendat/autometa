---
"@autometa/assertions": patch
---

fix(assertions): keep `.not` on the chain returned by `ensure.eventually` after a passing check. Previously `(await ensure.eventually(() => 1).not.toBe(2)).toBe(1)` passed because the returned chain dropped the negation. The same fix applies to the collected-failure path of `ensure.soft.eventually`.
