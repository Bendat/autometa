---
"@autometa/gherkin": patch
"@autometa/executor": patch
"@autometa/errors": patch
---

Nine registered symbols now take the one naming of the packages: `@autometa/<package>/<kebab-name>`. The gherkin table and doc-string specs are `@autometa/gherkin/table-spec` and `@autometa/gherkin/doc-string-spec`; the pending scenario error is `@autometa/executor/pending`; the step data carriers are `@autometa/executor/step-data-table`, `step-doc-string`, `step-doc-string-media-type`, `step-runtime` and `step-metadata`; the gherkin error context is `@autometa/errors/gherkin-context`. Copies of these packages must be installed from the same release to share a value made by the other: a copy that predates this release does not recognise the renamed symbols.
