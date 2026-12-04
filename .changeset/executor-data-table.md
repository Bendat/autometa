---
"@autometa/executor": minor
---

Add `world.runtime.getDataTable(options?)` and `world.runtime.requireDataTable(options?)`, which return the current step's table as a `DataTable` from `@autometa/gherkin` (strings, no coercion). `requireDataTable` throws a clear error when the step has no table; neither one clears the table. Pass `{ transpose: true }` to read a vertical key/value table. A standalone `getDataTable(world, options?)` is exported too. The `"matrix"` overloads of `getTable`, `consumeTable` and `requireTable` are marked `@deprecated` in favour of `DataTable#hashesBy()`; they keep working.
