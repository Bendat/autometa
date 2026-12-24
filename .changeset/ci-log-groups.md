---
"@autometa/cli": minor
"@autometa/config": minor
"@autometa/messages": minor
---

**Output in CI changes by default.** Under GitHub Actions, GitLab CI and Azure Pipelines, `autometa run` on the built-in
runtime now prints different lines than before, with no change to your project. `--ci-groups off` (or
`reporting: { ciGroups: "off" }`) keeps the old output, for a script that compares or parses it.

Each passed scenario's output is folded into a collapsed CI log group, and a failed scenario is left open: GitHub Actions
(with an `::error` annotation at the failing step), GitLab CI and Azure Pipelines, detected from `GITHUB_ACTIONS`,
`GITLAB_CI` and `TF_BUILD`. Choose with `reporting.ciGroups` or `--ci-groups` (`auto`, `off`, `github`, `gitlab`, `azure`).
Outside those CIs the output is unchanged. `createTerminalReport` takes `aroundScenario`, called around the lines of each
scenario.
