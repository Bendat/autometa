---
"@autometa/suite-tree": minor
"@autometa/core": minor
---

Export `StepHandlerWorld<W, O>`: the world a step's handler receives for the options `O` it declares, with `table` and `docString` typed by those options. A RegExp step's handler, whose overloads do not type its world, annotates it with this type instead of a hand-written `World & { readonly docString: ... }`, and the annotation then matches the table and doc string the step gets. `@autometa/core` re-exports it with the other suite-tree types. Additive: nothing changes at runtime.
