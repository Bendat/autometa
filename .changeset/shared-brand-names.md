---
"@autometa/gherkin": major
"@autometa/executor": major
"@autometa/errors": major
---

Nine registered symbols now take the one naming of the packages: `@autometa/<package>/<kebab-name>`. The gherkin table and doc-string specs are `@autometa/gherkin/table-spec` and `@autometa/gherkin/doc-string-spec`; the pending scenario error is `@autometa/executor/pending`; the step data carriers are `@autometa/executor/step-data-table`, `step-doc-string`, `step-doc-string-media-type`, `step-runtime` and `step-metadata`; the gherkin error context is `@autometa/errors/gherkin-context`. **Breaking:** a copy that predates this release does not recognise the renamed symbols, so a table or doc-string spec, a pending marker or a step's data made by one release is not seen by the other. Upgrade the Autometa packages together, as for the shared-state change.
