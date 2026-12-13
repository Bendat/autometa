---
"@autometa/config": minor
---

Add `reporting.report.panels`: a list of modules, relative to the config's folder, that add tabs to Autometa Report (`@autometa/report`). An environment that lists panels replaces the default's list. It is validated as a list of non-empty strings, and a misspelling of the key is reported as an unknown key.
