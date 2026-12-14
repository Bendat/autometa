---
"@autometa/app": patch
"@autometa/asserters": patch
"@autometa/assertions": patch
"@autometa/bind-decorator": patch
"@autometa/cli": patch
"@autometa/config": patch
"@autometa/coordinator": patch
"@autometa/autometa": patch
"@autometa/cucumber-expressions": patch
"@autometa/datetime": patch
"@autometa/dto-builder": patch
"@autometa/errors": patch
"@autometa/events": patch
"@autometa/executor": patch
"@autometa/file-proxies": patch
"@autometa/fixture-proxies": patch
"@autometa/gherkin": patch
"@autometa/http": patch
"@autometa/injection": patch
"@autometa/jest-executor": patch
"@autometa/jest-transformer": patch
"@autometa/messages": patch
"@autometa/openapi": patch
"@autometa/overloaded": patch
"@autometa/phrases": patch
"@autometa/playwright-executor": patch
"@autometa/playwright-loader": patch
"@autometa/project": patch
"@autometa/runner": patch
"@autometa/scopes": patch
"@autometa/status-codes": patch
"@autometa/test-builder": patch
"@autometa/testrail-cucumber": patch
"@autometa/types": patch
"@autometa/vitest-executor": patch
"@autometa/vitest-plugins": patch
---

Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/autometa` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
