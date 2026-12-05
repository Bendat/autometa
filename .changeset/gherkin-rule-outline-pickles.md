---
"@autometa/gherkin": patch
---

`generatePickles` now expands a Scenario Outline inside a `Rule` into one pickle per Examples row (it was emitted as a single unexpanded scenario). A row's pickle tags now include the Examples tags, as in Cucumber's own pickle compiler, for outlines at the top level and inside rules.
