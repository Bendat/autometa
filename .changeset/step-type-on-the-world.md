---
"@autometa/executor": minor
"@autometa/suite-tree": minor
---

Add `world.step.type`: `"context"`, `"action"`, `"outcome"` or `"unknown"`, typed as `StepType`. `step.keyword` is the word
as written, so it could not say whether an `And` was setup. `And` and `But`, and a language's own words for them, take the
type of the step before them, counted over the Feature Background, the Rule Background and the scenario's steps; `*` is
`"unknown"`. It is on the world of a step, `BeforeStep` and `AfterStep`, and on the step metadata the executor gives hooks.
