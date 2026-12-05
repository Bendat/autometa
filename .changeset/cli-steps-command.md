---
"@autometa/cli": minor
---

feat(cli): add `autometa steps`, which reports undefined, ambiguous, out-of-scope and unused steps across the project without running anything. It loads the project with its step definitions, resolves `-g`, `-m`, `-t`, `-e` and feature paths as `run` does, and plans it with `planProject`. Text or `--json` (schema `autometa.steps/v1`); exit `0` by default, `4` under `--strict` for an undefined, ambiguous or out-of-scope step or a warning, `2` for a config or selection error, `3` when a step file throws while it loads. Also exports `stepsProject` and `buildStepsReport`.
