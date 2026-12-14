---
"@autometa/suite-tree": major
"@autometa/autometa": major
---

A key that a step's, hook's or fixture's options do not have, or that a `defineParameterType` or `defineMatcher` definition does not take, is refused with AM2502 where it is written, with the nearest known key and the list of the ones the call takes. Before, it was ignored: `{ timout: 5000 }` ran the step with no limit. A hook's `tags` must be a string and its `order` a finite number. In TypeScript, a hook's options are checked key by key as a step's are, so an extra key in a variable or a spread is a compile error too (`CheckHookOptions`). The unknown-slot, unknown-key and unknown-option errors that existed now suggest the nearest name. **Breaking:** a project that passed a key the call does not take stops at load with exit code 3; remove the key or fix its spelling.
