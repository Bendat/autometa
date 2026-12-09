---
"@autometa/project": minor
---

Planning a suite tree warns (AM2532) when a selected feature runs on a config group or module that the tree gives no node. Such a node is empty: its features run on the nearest ancestor with a node, which is the inheritance rule, and the warning names that node and says how to declare the missing one. Only a selected feature is reported, so a `-g` or `-m` run that skips a sibling stays quiet. `verify --strict` counts it as a warning. The project loader also treats AM2533 (from `@autometa/suite-tree`, a second root from another file) as a load error, exit code 3.
