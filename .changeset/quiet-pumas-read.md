---
"@autometa/cucumber-expressions": patch
"@autometa/suite-tree": patch
"@autometa/test-builder": patch
"@autometa/project": patch
---

A parameter type's RegExp keeps its `u` flag: `/\p{Lu}[\p{L} ]*/u` now matches accented names. An expression that names
such a type is compiled with `u`. The other flags (`i`, `s`, `m`, `g`, `y`, `v`) cannot apply to one parameter of a step
expression, so `defineParameterType` now refuses them, naming the type and the flag. Before, `s` and `v` were dropped
silently; remove them if a suite has them.
