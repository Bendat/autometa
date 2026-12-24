---
"@autometa/suite-tree": patch
---

An error raised as the worker's scopes end now says, through `@autometa/suite-tree/internal`, which fixture or hook
failed, so that `autometa perf` can name it. Its message is unchanged.
