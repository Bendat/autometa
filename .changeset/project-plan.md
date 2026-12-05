---
"@autometa/project": minor
---

feat(project): `planProject(model, { live? })` binds every step of every selected scenario to a definition, or reports it undefined (AM2101), ambiguous (AM2102), out of scope (AM2103, AM2104), and checks the definitions for a misregistered step file (AM2105), an expression that does not compile (AM2106), twins (AM2107) and unused steps (AM2109). It is pure, matches the way a run does (a more specific node's definition wins over a broader one), checks each outline example, and with the live table compiles against the runner's own parameter types. `loadProject({ definitions: true })` now records each scenario's steps (`ScenarioModel.steps`) so the plan needs no feature file; the conformance kit gains `checkPlan` and plan expectations on its scope projects. Adds a dependency on `@cucumber/cucumber-expressions`.
