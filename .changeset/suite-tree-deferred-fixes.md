---
"@autometa/suite-tree": patch
"@autometa/project": patch
---

Four suite-tree fixes deferred from the first two slices. Under `stepScoping: "global"`, a step of a node outside the feature's chain converts its parameters with the types of its own chain, not the feature's. `cleanup.add` in `BeforeFeature` and `AfterFeature` now runs, after the feature's last scenario and its `AfterFeature` hooks, last in first out. `ensure(...).toEqual` compares arrays by index, so a hole in a sparse array differs from a present entry. A tree's definitions report the line where the author called `Given`, `When`, `Then` or a hook, not the executor's.
