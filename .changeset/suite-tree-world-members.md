---
"@autometa/suite-tree": major
"@autometa/autometa": major
---

A world has the members its type has. `scenario`, `attach` and `skip` are on a scenario's worlds only, and no fixture's world has `step`, `table` or `docString`. A worker-scoped fixture's world had `scenario` and `step` of whichever step read it first, and its `skip` acted on that step's scenario. **Breaking** only for code that is not type-checked: a hook or fixture of feature scope or wider that read one of them, or a scenario fixture that read `step`, `table` or `docString`, now reads `undefined`. The types are unchanged.
