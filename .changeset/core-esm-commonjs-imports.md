---
"@autometa/assertions": patch
"@autometa/asserters": patch
"@autometa/project": patch
"@autometa/fixture-proxies": patch
"@autometa/cli": patch
"@autometa/http": patch
"@autometa/openapi": patch
---

Fixes the ES module build of `@autometa/autometa` failing to load under Playwright's loader with "Named export 'getPath' not found. The requested module '@jest/expect-utils' is a CommonJS module". These packages imported names from CommonJS dependencies (`@jest/expect-utils`, `jest-diff`, `jest-matcher-utils`, `closest-match`, `@babel/code-frame`, `esbuild`, `cli-highlight`, `yaml`), which Node resolves only for the names it can detect statically. They now read the names off the module namespace, which works under every loader and in the CommonJS build. `import { defineSuite } from "@autometa/autometa"` now works on every runner, Playwright included. `pnpm run verify:entrypoints` fails when a built ES module file imports a named export from a CommonJS-only dependency.
