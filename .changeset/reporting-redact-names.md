---
"@autometa/env": minor
"@autometa/config": minor
"@autometa/cli": patch
"@autometa/project": patch
---

`reporting.redact` in the config lists the names of environment variables whose values are masked from the start of every run, in the main process and in every worker, as `‹NAME›`. It is for a value whose name does not look like a secret (`CAFE_RELAY_ADDRESS`). The config takes names only: an entry that is not a variable name fails config validation, so a literal value is never committed. A name that is unset or empty is ignored, and the 6-character floor and the AM2530 warning apply as they do to a declared secret. An environment's list is added to the default's, without duplicates. `@autometa/env` exports `registerNamedSecrets(names, env)` for this.
