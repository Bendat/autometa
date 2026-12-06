---
"@autometa/project": minor
---

Load a project written as a suite tree. With `definitions: true`, `loadProject` reads the nodes and registrations that `@autometa/suite-tree` left behind and returns them as the same step and hook inputs the builder gives, with each step on the node it was registered on. A project that uses both the builder and a tree is `AM2503`; a tree node the config does not declare under `modules.groups` is `AM2504`. The collector is also exported from `@autometa/project/tree`. `loadProject` now forgets the project's own modules around an import when it uses its default loader, so a second load in one process reads the files again. `planProject` accepts `environmentOf` on its live table, for definitions whose parameter types belong to a node.
