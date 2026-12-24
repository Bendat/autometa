---
"@autometa/suite-tree": minor
"@autometa/assertions": minor
---

Assertion ergonomics:

- A facet's `ensure` is typed with the domain matchers its context names:
  `FacetContext<Need, { toBeOnTheMenu: typeof toBeOnTheMenu }>`.
- A node matcher's failure names its subject in its first line, `ensure(cups).toBeEven()`, when the
  chain or the matcher names one.
- A passing assertion record compares what the matcher read: `toHaveLength` keeps the length and
  `toHaveProperty` the property, not the whole received value.
- A node's domain matchers are typed on the chains `each`, `toSatisfyAll` and `toSatisfyAny` give
  their callbacks, and after `as`, `map`, `pluck` and `prop`.
