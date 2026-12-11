---
"@autometa/suite-tree": patch
---

An anchored step pack (`defineStepPack(node, name, register)`) no longer checks `ensure` and `is` in its need: the need is the anchor's world without them. A node below the anchor has every matcher and facet the anchor has, so a module that adds its own matchers or facets now takes the pack. A need the pack states with `requires` is still checked. Type-checking a large suite with anchored packs is about 60,000 instantiations cheaper.
