---
"@autometa/codemod": minor
---

Add `@autometa/codemod`, the v0 to v1 migration codemod. Run `autometa-codemod v0-to-v1 "<globs>"` with `--dry-run` to print a diff, `--only` to run named rules, `--list-rules` to see them and `--report json` for a machine-readable leftovers report. The first rules are `hook-names` (`BeforeScenario`/`AfterScenario` to `Before`/`After`, v0 `Setup`/`Teardown` to `BeforeAll`/`AfterAll`) and `parameter-type-keys` (`regex`/`transform` to `regexp`/`transformer`). Sites a rule cannot change safely are listed with a code, file and line, and running the codemod twice changes nothing.
