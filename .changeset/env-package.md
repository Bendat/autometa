---
"@autometa/env": minor
---

A new package: typed environment variables for the suite tree. `defineEnv` and the `e` builders (string, url, int, number, port, bool, enum, duration, list, json, from), `schema.extend` with refinements through a parent handle, layered `.env` files (`.env`, `.env.<profile>`, `.env.local`, `.env.<profile>.local`, the process environment; the `.local` files are skipped in CI), named requirements and a process-wide redactor that masks secrets. AM2521 and AM2524.
