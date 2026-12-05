---
"@autometa/openapi": minor
"@autometa/cli": patch
---

Bundle `$ref`s with `@scalar/json-magic` and check against the maintained `@readme/openapi-schemas`, instead of an in-house loader and vendored schemas. `loadSpec` and `runGenerateOpenapi` now return promises. Findings keep their AM44xx codes, files and lines. An anchor reference into another file is reported as AM4405 with a hint, and a relocated `$defs` reference is percent-encoded in `standaloneSchema`.
