---
"@autometa/asserters": patch
"@autometa/assertions": patch
"@autometa/autometa": patch
"@autometa/bind-decorator": patch
"@autometa/cli": patch
"@autometa/config": patch
"@autometa/coordinator": patch
"@autometa/cucumber-expressions": patch
"@autometa/datetime": patch
"@autometa/dto-builder": patch
"@autometa/env": patch
"@autometa/errors": patch
"@autometa/events": patch
"@autometa/executor": patch
"@autometa/gherkin": patch
"@autometa/http": patch
"@autometa/injection": patch
"@autometa/jest-executor": patch
"@autometa/jest-transformer": patch
"@autometa/messages": patch
"@autometa/openapi": patch
"@autometa/phrases": patch
"@autometa/playwright-executor": patch
"@autometa/playwright-loader": patch
"@autometa/project": patch
"@autometa/report": patch
"@autometa/runner": patch
"@autometa/scopes": patch
"@autometa/status-codes": patch
"@autometa/suite-tree": patch
"@autometa/test-builder": patch
"@autometa/testrail-cucumber": patch
"@autometa/types": patch
"@autometa/vitest-executor": patch
"@autometa/vitest-plugins": patch
---

The built files of every package now carry source maps that lead back to the right lines of the source. They were tens of lines off, because the shared build configuration ran Rollup over each bundle after esbuild (`treeshake: true`) and the maps Rollup wrote did not follow the code it moved. A code frame, the `Step definition file:line` of a failing step, a hook's call site and the stack of an error read from an installed package could name a neighbouring line. The build now leaves Rollup out (esbuild still drops what a bundle does not use) and shims `import.meta.url` in the `.cjs` files, so the output differs from before only in being a little larger (a few percent for most packages) and in the maps being correct. `@autometa/executor` and `@autometa/project` also find the tag-expression parser in the CommonJS build, where the package hands over its own `module.exports` as `default`.
