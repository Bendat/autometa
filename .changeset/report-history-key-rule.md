---
"@autometa/report": patch
"@autometa/project": minor
"@autometa/cli": minor
---

Two scenarios of one feature with the same name in different Rules no longer share a history: the rule's name joins the history key when another scenario of the feature has the name, which is when a quarantine entry needs `rule`. Every other key is unchanged. For the scenarios in a Rule that did share a name, the old points are given to neither.

`autometa verify` and the preflight of `autometa run` warn with AM2114 when two scenarios cannot be told apart (the same Rule and name, and no `@id:` tag). It is not an error: `verify` still exits `0`, and `--strict` exits `4`. One `@id:` value on two or more scenarios of the project is an error, AM2115, naming each of them: `verify` exits `4`, `run` prints it and goes on, and `--strict` stops it. A tag on a feature or a rule that has several scenarios counts. An `@id:` with no value is no longer read as an id by the report.

`@autometa/project/pure` exports `isNamedBy`, `namingRule` and `rowCellsKey`.
