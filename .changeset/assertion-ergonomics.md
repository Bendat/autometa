---
"@autometa/suite-tree": minor
"@autometa/assertions": minor
---

Assertion ergonomics:

- A facet's `ensure` is typed with the domain matchers its context names:
  `FacetContext<Need, { toBeOnTheMenu: typeof toBeOnTheMenu }>`.
- A facet's context hands it the world's built-ins (`log`, `attach`, `skip`, `unique`, `run`,
  `cleanup`, `scenario`, `feature`, `is`), so its need says only what the suite adds.
- `scenario.startedAt` says when the scenario began.
- A facet that uses `attach`, `skip`, `scenario`, `feature` or `unique` where the world has none
  fails with `AM2510`, naming the member and the scope.
- A node matcher's failure names its subject in its first line, `ensure(cups).toBeEven()`, when the
  chain or the matcher names one.
- A passing assertion record compares what the matcher read: `toHaveLength` keeps the length and
  `toHaveProperty` the property, not the whole received value.
- A node's domain matchers are typed on the chains `each`, `toSatisfyAll` and `toSatisfyAny` give
  their callbacks, and after `as`, `map`, `pluck` and `prop`.

`ScenarioInfo` gains `startedAt`, and `FacetContext` gains `is`, `log`, `attach`, `skip`, `unique`,
`run`, `cleanup`, `scenario` and `feature`. Code that builds either object itself, such as a test
double, has to add them.
