---
"@autometa/project": minor
---

`AM2524` and `AM2525` join the diagnostic codes, exported from `@autometa/project` and `@autometa/project/pure` as `AM2523` is, so a preflight finding about a node's env is a `ProjectDiagnostic`. `ProjectDiagnostic` gains an optional `scenarios` field: for these two codes, how many selected scenarios run on `node` and so would fail. Neither code is a load error.
