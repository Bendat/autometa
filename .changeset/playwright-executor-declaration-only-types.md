---
"@autometa/playwright-executor": patch
---

Emit only declarations from the types build so the published ESM entry (`dist/index.js`) is always the tsup bundle that matches its source map and the CJS entry, instead of whichever of tsup or tsc happened to write it last.
