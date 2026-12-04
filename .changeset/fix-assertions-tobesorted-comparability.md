---
"@autometa/assertions": patch
---

Fix `toBeSorted` so that incomparable keys always fail. The check stopped at the first out-of-order pair, so `ensure([2, 1, "a"]).not.toBeSorted()` passed without reporting that a number cannot be compared with a string. Every pair is now checked for comparability before the order is decided, with or without `.not`.
