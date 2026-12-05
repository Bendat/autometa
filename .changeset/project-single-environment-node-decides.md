---
"@autometa/project": minor
---

Under `stepScoping: scoped` a project with one steps environment resolves like any other: the node decides. A group's feature no longer borrows the root's only environment (it fails with AM2108 naming the groups that have one), and AM2105 now also checks a project that exports a single environment. Without scoping the one environment still serves every node.
