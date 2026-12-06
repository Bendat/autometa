---
"@autometa/phrases": patch
---

Re-export `IFromPhrase` as a type. It was re-exported as a value, so an ES module loader that runs `src` directly, such as Playwright with a source-aliased tsconfig, failed with "does not provide an export named 'IFromPhrase'".
