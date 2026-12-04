---
"@autometa/cli": patch
---

The module loader that compiles TypeScript config and step files now keeps `@autometa/*` and `@cucumber/*` external, as the standalone module compiler already does. A tsconfig `paths` alias to package sources no longer makes esbuild bundle the ESM-only `@cucumber/gherkin`.
