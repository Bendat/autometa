---
"@autometa/project": major
"@autometa/cli": major
---

`autometa verify`, `autometa steps` and the plan now check each bound step's table and doc string against the definition it binds to, on a suite-tree project, before a run: a feature that gives a step a table its definition does not declare is `AM2302`, a doc string it does not declare is `AM2309`, and a table or doc string the definition declares (not `.optional()`) that the feature does not give is `AM2301` or `AM2309`. Each is an error at the feature file's line, with the code and message the step's start gives, and it names the definition's file and line. Breaking: a project that passed `verify` and has such a step now fails the `resolve` stage (exit 4). A run without `verify` is unchanged: the preflight prints the finding and the scenario fails with the same code when the step starts. The steps report (`autometa.steps/v1`) gains `stepData` and `counts.stepData`. `@autometa/project` exports `AM2301`, `AM2302` and `AM2309`, records `table` and `docString` on a model's `ScenarioStep`, and reads `stepDataProblems` from a live table.

`verify`'s `bind` stage now converts a suite-tree project's arguments with the parameter types of the feature's own node. It found no registry for a tree before, counted every step as unreachable and checked nothing; a transformer that throws is now `AM2110` at the feature line, and one that reads the scenario's world is left for the run. A tree parameter type's transformer is called with the world a match gives it.
