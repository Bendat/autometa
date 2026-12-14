---
"@autometa/autometa": patch
"@autometa/cli": patch
---

Fix ESM entry points that failed to load in plain Node: `@autometa/autometa` re-exported executor types as runtime values, and `@autometa/cli` imported `source-map-support/register` without the `.js` extension.
