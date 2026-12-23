---
"@autometa/report": patch
"@autometa/project": minor
"@autometa/cli": patch
---

Two scenarios of one feature with the same name in different Rules no longer share a history: the rule's name joins the history key when another scenario of the feature has the name, which is when a quarantine entry needs `rule`. Every other key is unchanged. For the scenarios in a Rule that did share a name, the old points are given to neither.

`autometa verify` and the preflight of `autometa run` warn with AM2114 when two scenarios cannot be told apart (the same Rule and name, and no `@id:` tag). It is not an error: `verify` still exits `0`, and `--strict` exits `4`. `@autometa/project/pure` exports `isNamedBy`, `namingRule` and `rowCellsKey`.
