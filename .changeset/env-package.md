---
"@autometa/env": minor
---

A new package: typed environment variables for the suite tree. `defineEnv` and the `e` builders (string, url, int, number, port, bool, enum, duration, list, json, from), `schema.extend` with refinements through a parent handle, layered `.env` files (`.env`, `.env.<profile>`, `.env.local`, `.env.<profile>.local`, the process environment; the `.local` files are skipped in CI; a blank value counts as unset; UTF-8 and UTF-16 files with or without a byte-order mark; process names match case-insensitively on Windows), named requirements, deeply frozen values, defaults checked when the env is declared, and a process-wide redactor that masks secrets in every text an error carries (`message`, `stack`, `cause`, `actual`, `expected`, aggregate failures and pending reasons) whatever the realm it came from. A schema issue never repeats a secret value. AM2521 and AM2524.
