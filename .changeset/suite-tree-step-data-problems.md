---
"@autometa/suite-tree": minor
---

Add `stepDataProblems`, the check of a bound step's table and doc string without running it: what `undeclaredStepData` finds (`AM2302`, `AM2309`) and a declaration that is not `.optional()` while the feature gives nothing (`AM2301`, `AM2309`), with the message the step's start gives. The registry installs it, so `@autometa/project`'s plan reads it for `autometa verify` without importing this package. The step-start check is unchanged.
