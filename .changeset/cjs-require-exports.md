---
"@autometa/overloaded": patch
"@autometa/types": patch
---

Point the `require` export and `main` at the CommonJS build (`dist/index.cjs`). Previously `require` resolved to an ES module, which fails on Node versions without `require(esm)` support.
