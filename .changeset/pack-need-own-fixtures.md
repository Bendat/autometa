---
"@autometa/suite-tree": patch
---

A step pack's `need<T>()` is now met by the node's own method-form `fixtures({ fixture, packageFixture, layers })`, in the same declaration that lists the pack in `use`. Before, `use: [pack]` reported the need as missing even though the node provided it, because the check ran before the node's fixtures were inferred. A need that nothing provides still fails, and the message still names every missing piece. The compiler now reports an unmet need on the node's declaration instead of on its `use` entry.
