---
"@autometa/scopes": patch
"@autometa/runner": patch
---

A step or hook definition's recorded `source` now points at the user's step file and line instead of the registering library. Autometa's own packages are skipped by package name as well as by path, and a step file the CLI compiled into its cache is mapped back through the bundle's inline source map to the original `.ts` file. The Cucumber Messages `stepDefinition.sourceReference` therefore appears for step files inside the project.
