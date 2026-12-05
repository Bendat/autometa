---
"@autometa/project": minor
---

Hooks of equal `order` run root first, then group, then module, and in registration order within a node, under every runner (D-49 extended to hooks). A hook belongs to the node its file sits on. `createFeatureScopePlan` takes an optional `hookRank`, and `orderHooksByRank` is exported from `@autometa/project/rc`. The conformance kit gains `hooks/order` (with an `ordered` trace) and `scope/single-environment`.
