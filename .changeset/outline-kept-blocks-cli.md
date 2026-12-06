---
"@autometa/cli": patch
---

`autometa verify`'s bind stage takes the rows that run from the plan's kept Examples blocks (`rowsThatRun`) instead of working out the tag expression again from the parsed feature. It still reads the parsed feature for a step with more distinct texts than the model keeps, so every kept row of such a step is checked.
