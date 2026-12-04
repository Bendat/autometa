---
"@autometa/executor": minor
---

Run each step handler in a step scope. `runInStepScope`, `tryGetStepScope` and the `StepScope` type are exported: code running inside a step can register an end-of-step finalizer that decides the step's outcome, which is how `ensure.soft` failures fail the step with one aggregated error listing all of them. Steps that register nothing behave exactly as before.
