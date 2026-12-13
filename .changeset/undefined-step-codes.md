---
"@autometa/test-builder": patch
"@autometa/project": patch
"@autometa/scopes": patch
---

An undefined step now fails at run time with a code, on every host (the standalone runtime, Vitest, Jest and Playwright), as a `DiagnosticError` whose message starts with the code. A step no definition matches is `AM2101`. A step whose definition exists on a node the feature cannot see is `AM2103` (`AM2104` for a sibling module), with the plan's own text: it names the definition, its node and its file and line, as the preflight and `autometa steps` print it. The plan records the finding in the manifest's bindings (`outOfScope`, an optional field on a recorded step; a manifest without it still reads, and reports the step as `AM2101`).

The run-time message text changes, so anything that matches it should be updated: it now starts with `AM2101: No step definition matched:` instead of `No step definition matched:`, and the error's class is `DiagnosticError` rather than `Error`. The "Closest step (weak match)" suggestion is gone from the run-time error, because a definition that only shares the keyword with the step pointed at something unrelated; a near match is still listed. The dry-run report keeps its weak-match hint.
