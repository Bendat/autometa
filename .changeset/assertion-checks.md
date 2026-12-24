---
"@autometa/assertions": minor
"@autometa/autometa": minor
---

`assertionChecks`: the built-in matchers that compare values, as pure functions that return the verdict
a `defineMatcher` check returns (`pass`, `message(negated)`, `actual`, `expected`). A domain matcher can
`return assertionChecks.toMatchTable(actual, rows)` and fail with the built-in's message and diff. The
built-in matchers run on the same functions, with unchanged output.
