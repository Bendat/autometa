---
"@autometa/gherkin": major
---

A pickle step's `type` was `"action"` for every `And`, `But` and `*`. `And` and `But` now take the type of the step before
them and `*` is `"unknown"`, as in Cucumber's own pickle compiler, so `SimplePickleStep.type` has a fourth value,
`"unknown"`. The rule is exported as `resolveStepTypes(steps)`.
