---
"@autometa/project": minor
---

Behaviour change on the rc line (D-53 item 4): under `stepScoping: scoped` a project with one steps environment resolves like any other, so the node decides. A group's feature no longer runs in the root's only environment; it fails naming the groups that have one. Register a group's steps on `baseRunner.group("<name>").steps()`. AM2105 now also checks a project that exports a single environment. Without scoping the one environment still serves every node.
