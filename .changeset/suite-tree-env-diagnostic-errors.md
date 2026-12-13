---
"@autometa/suite-tree": major
"@autometa/env": major
---

**Breaking:** the suite tree's and env's errors take the one message form, `AM2507: text`, and extend `DiagnosticError`.

`SuiteTreeError` and `EnvError` were printed `AM2507  text`, with two spaces. They are now `AM2507: text`, one colon and one space, the same form every diagnostic has. A test or a log that matched the two spaces (`toContain("AM2502  …")`, `toThrow(/AM2521  …/)`) matches the colon form instead. `EnvError.detail` is the base class's `detail`, the text without the code, and both classes carry `code`, `name` and `exitCode` as before: `exitCode` is 3 for AM2533 and absent on the others. `isDiagnosticError` recognises both by shape.
