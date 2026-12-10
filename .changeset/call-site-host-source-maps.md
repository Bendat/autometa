---
"@autometa/scopes": patch
---

Recorded call sites are now the line and column as written under Vitest and Jest. `captureCallSite` used to take the position from the engine's raw stack frame, which under those runners is a position in the transformed code, so hook and step failure text, hook `source`s, the Messages catalogue and the report named the wrong line. It now asks the `Error.prepareStackTrace` the runner installed (which applies the transform's source map) to map the selected frame. The standalone runtime, where no such function is installed, is unchanged.
