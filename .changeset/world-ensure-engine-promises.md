---
"@autometa/suite-tree": patch
---

fix(suite-tree): the world no longer wraps the engine's promises. A soft node's `ensure` is the engine's `ensure.soft.readable`, so `.value` flows through `resolves` and `rejects` inside the engine and an un-awaited `resolves`/`rejects` fails the step with `AM5001`, and a crash the step caught does not fail it, exactly as in a hard node. A matcher or facet named like an engine internal (`fail`, `state`, ...) is refused with `AM2502`.
