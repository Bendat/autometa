---
"@autometa/cli": minor
"@autometa/config": minor
"@autometa/openapi": minor
---

feat(cli): add `autometa generate openapi`

- `@autometa/config` gets an `openapi.specs` section: each spec has a name, a `source` file and an optional `validate: "warn"`. Environments merge by spec name, and a misspelt key is reported like any unknown key.
- `autometa generate openapi [specs...]` reads the section and writes typed code for each spec into `src/generated/openapi/<name>/`. `--check` writes nothing and exits with 1 when a generated file is missing, out of date or left over (`AM4410`). `-c` and `-e` work as for `run`.
- `@autometa/openapi/runner` is what the command calls: `runGenerateOpenapi` takes the project root and the specs and returns what was written, the warnings and the findings.
- `@autometa/openapi` is an optional peer dependency of `@autometa/cli`. Without it the command stops with `AM4412`.
- New codes `AM4411` (no spec to generate, or a name that is not configured) and `AM4412`.
