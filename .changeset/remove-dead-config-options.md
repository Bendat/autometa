---
"@autometa/config": minor
"@autometa/autometa": minor
"@autometa/playwright-loader": patch
---

Removed `test.groupLogging` and `shim` (neither was read). Remove them from your config; TypeScript flags them in `defineConfig`. `@autometa/autometa` no longer re-exports the `shim` types.
