---
"@autometa/project": patch
---

Under `modules.stepScoping: "global"` a feature now runs every node's hooks, as it can use every node's steps. A root feature that used a group's step ran without that group's `Before` and `After` hooks, so what the hook set up was missing (`AM2507`) while `autometa verify` passed. Under `"scoped"` a node's hooks still reach only its own features and the nodes below it, and a tag expression on a hook still narrows it.
