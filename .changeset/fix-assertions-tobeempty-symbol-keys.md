---
"@autometa/assertions": patch
---

Fix `toBeEmpty()` on plain objects so that own enumerable symbol keys count as properties. `ensure({ [Symbol("data")]: 1 }).toBeEmpty()` used to pass, because only string keys were counted. The failure message counts symbol keys too, and the assertions reference documents them.
