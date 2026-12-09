---
"@autometa/env": minor
---

A key declared `.secret()` that resolves to a value shorter than six characters now gives a startup warning, `AM2530` (a process warning of type `AutometaEnvWarning`), once per key per process. It names the key and never the value, because a value that short is not masked. `@autometa/env` also exports `registerEnvironmentSecrets` and `secretsFromEnvironment`: the name-based fallback for secret-looking `process.env` variables, moved here from the CLI.
