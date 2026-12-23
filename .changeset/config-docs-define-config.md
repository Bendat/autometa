---
"@autometa/config": patch
---

Every part of `defineConfig` now has a doc comment your editor shows on hover: the function, the environment selector,
`Config.resolve` and its options, and what the build hooks are given. Comments that said the selector's detectors run in
a fixed order, and that `resolve({ env })` keeps `process.env` out altogether, are corrected.
