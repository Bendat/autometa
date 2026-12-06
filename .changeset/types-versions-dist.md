---
"@autometa/errors": patch
"@autometa/openapi": patch
"@autometa/project": patch
---

Point `typesVersions` at the published `dist` declarations. They pointed at `src`, which is not published, so installed copies had no types under `moduleResolution: "node"`.
