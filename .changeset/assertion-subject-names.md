---
"@autometa/assertions": minor
"@autometa/suite-tree": minor
---

`ensure(value).as("the repair job")` names a check's subject (the `label` option, on the chain), and
`defineMatcher({ subject: "the repair job", check })` gives a domain matcher a default name, so a record
no longer says "value has outcome 'applied'". `extendEnsure` takes `subjects` for the same.
