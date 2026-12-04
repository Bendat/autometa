---
"@autometa/test-builder": minor
"@autometa/executor": patch
---

Closest-step suggestions for undefined steps are now placeholder-aware. Parameters (`{string}`, `{int}`, custom parameter types, regex groups), optional text and `a/b` alternatives no longer count as differences, so typos in steps with long strings or several numbers produce suggestions instead of none. When no same-keyword definition passes the similarity threshold, the best one is still shown as "Closest step (weak match)" in both the run-time error and the `--dry-run` report. `StepResolutionIssue.suggestions` gains an optional `weakMatch` flag.
