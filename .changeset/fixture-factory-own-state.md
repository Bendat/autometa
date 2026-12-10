---
"@autometa/suite-tree": patch
---

A fixture factory's `state` now includes the slots its own node declares, not only the ones it inherits. `defineSuite({ state: { n: slot<number>() }, fixtures: ({ layers }) => layers({ twice: ({ state }) => state.n * 2 }) })` type-checks without a cast; it already held the slot at run time.
