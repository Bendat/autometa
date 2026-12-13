---
"@autometa/project": patch
---

Fix `getProject` and `getProjectSync` returning stale quarantine matches. A project with a quarantine file is no longer served from the in-process cache after one of its feature files is edited (a scenario renamed, lines inserted above it, example rows changed), so `model.quarantine` and `featureEntry(...).quarantine` follow the features without a change to the config or the quarantine file. A feature file that did not parse when the project loaded is watched too, so repairing it matches the entries that name its scenarios. The `AM2402` text for a `@failing` or `@fails` tag now says what the tag does until 1.0 removes it: it inverts the result.

A process that stays up past midnight UTC also resolves the quarantine file again, so an entry stops holding once its `expires` day has ended.
