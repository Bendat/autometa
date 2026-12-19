---
"@autometa/gherkin": minor
"@autometa/suite-tree": minor
"@autometa/project": major
"@autometa/cli": major
---

`autometa verify`, `autometa steps` and the plan now check a feature table's header against the columns its step declares, before a run, on a suite-tree project. A header no declared column reads is `AM2304`, a declared column with no header is `AM2303`, and two headers for one column are `AM2312`. Each is an error at the feature file's line with the code and message the step's start gives, wherever the step is defined (the root node or a group's module node, scoped or global step visibility, groups declared or discovered); `verify` exits 4. The plan checked only whether a table was present before, so a table with an undeclared column passed `verify` and failed when the step ran. A cell that does not fit its column's type is still found when the step runs, and a table whose header is an outline's `<placeholder>` is left to the run. `@autometa/gherkin` exports `checkTableHeader`, `@autometa/project` exports `AM2303`, `AM2304` and `AM2312` and records `tableHeader` on a model's `ScenarioStep`, and the steps report counts these findings under `stepData`. A project whose tables do not fit their steps, which passed `verify` before, now fails it.
