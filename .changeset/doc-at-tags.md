---
"@autometa/cli": patch
"@autometa/config": patch
"@autometa/events": patch
"@autometa/executor": patch
"@autometa/gherkin": patch
"@autometa/injection": patch
"@autometa/playwright-loader": patch
"@autometa/project": patch
"@autometa/scopes": patch
"@autometa/suite-tree": patch
"@autometa/testrail-cucumber": patch
---

Doc comments no longer cut an editor hover or the API reference short at a tag name. A tag name written in a comment, such as an `@` in a tag expression, is now in its own code span, so the description reads in full. Only comment text changed; no behaviour changes.
