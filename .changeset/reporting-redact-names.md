---
"@autometa/env": minor
"@autometa/config": minor
"@autometa/cli": patch
"@autometa/project": patch
---

`reporting.redact` in the config lists the names of environment variables whose values are masked from the start of every run, in the main process and in every worker, as `‹NAME›`. It is for a value whose name does not look like a secret (`CAFE_RELAY_ADDRESS`). The config takes names only: an entry that is not a variable name fails config validation, so a literal value is never committed. A name is read from the run's env layers (the project's `.env`, `.env.<profile>`, `.env.local` and `.env.<profile>.local` files, then the process environment), and a name no layer sets is ignored. The 6-character floor and the AM2530 warning apply as they do to a declared secret. An environment's list is added to the default's, without duplicates. `@autometa/env` exports `registerNamedSecrets(names, env)` and `registerPoolSecrets(names, pool)` for this.
