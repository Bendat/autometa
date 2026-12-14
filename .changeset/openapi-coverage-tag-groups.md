---
"@autometa/openapi": minor
---

feat(openapi): the coverage document carries the spec's `x-tagGroups`

`coverage.json` gains an optional `tagGroups` list (`[{ "name": "Sales", "tags": ["orders", "billing"] }]`), copied from the spec's `x-tagGroups` (the Redoc extension) when it declares any, and left out when it does not. A reader can group a large spec's operations by tag the way the spec's author does; Autometa Report uses it to name the group of each tag. The document's version stays 1: a reader that does not know the field ignores it. The exported `CoverageTagGroup` type describes an entry.
