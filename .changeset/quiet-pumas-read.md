---
"@autometa/cucumber-expressions": patch
"@autometa/suite-tree": patch
"@autometa/test-builder": patch
"@autometa/project": patch
---

A parameter type's RegExp keeps its `u` flag: `/\p{Lu}[\p{L} ]*/u` now matches accented names. An expression that names
such a type is compiled with `u`. `i`, `m`, `g` and `y` were already refused by Cucumber, and the error now names the
type. `s` and `v` are still ignored, now with the warning AM2541; 2.0 will refuse them.
A pattern that an expression cannot use is the diagnostic AM2542, which says which step was being matched.
