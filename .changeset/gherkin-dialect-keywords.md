---
"@autometa/gherkin": patch
"@autometa/test-builder": patch
---

A feature written in another Gherkin dialect (`# language: pt`, `de`, `fr` and the rest) now runs. Steps whose keyword is not English, such as `Dado`, `Quando` and `Então`, failed before any step ran with `Unsupported Gherkin step keyword`. A parsed step now carries a `keywordType` (`context`, `action`, `outcome`, `conjunction` or `unknown`) taken from the Gherkin parser, and the test plan reads it to pick a `Given`, `When` or `Then` definition. A conjunction or `*` in any language takes any definition, as `And`, `But` and `*` do.
