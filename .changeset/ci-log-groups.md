---
"@autometa/cli": minor
"@autometa/config": minor
"@autometa/messages": minor
---

`autometa run` on the built-in runtime folds each passed scenario's output into a collapsed CI log group, and leaves a failed
scenario open: GitHub Actions (with an `::error` annotation at the failing step), GitLab CI and Azure Pipelines, detected from
`GITHUB_ACTIONS`, `GITLAB_CI` and `TF_BUILD`. Choose with `reporting.ciGroups` or `--ci-groups` (`auto`, `off`, `github`,
`gitlab`, `azure`). Outside those CIs the output is unchanged; a script that compares what a run prints in CI can use `off`.
`createTerminalReport` takes `aroundScenario`, called around the lines of each scenario.
