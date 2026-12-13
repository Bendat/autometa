---
"@autometa/env": patch
---

A value that does not parse is reported as `invalid` in the node's env even when another copy of `@autometa/env` declared the variable. `resolveNodeEnv` recognised a failed parse with `instanceof`, so a variable made by the project's copy and read by the tool's copy (as `autometa env check` does) threw the parser's raw error instead of being listed with the keys that are wrong. A failure now carries a `Symbol.for` brand, as the schema and variable brands do.
