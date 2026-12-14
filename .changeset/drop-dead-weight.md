---
"@autometa/assertions": patch
"@autometa/bind-decorator": patch
"@autometa/cli": patch
"@autometa/cucumber-expressions": patch
"@autometa/dto-builder": patch
"@autometa/executor": patch
"@autometa/gherkin": patch
"@autometa/http": patch
"@autometa/runner": patch
---

Drops what 1.0 does not need.

`@autometa/app`, `@autometa/overloaded`, `@autometa/file-proxies` and `@autometa/fixture-proxies` are removed from the repository and are not part of 1.0. Nothing in Autometa imported them, and the suite tree replaces what they did: [Packages that are gone in 1.0](https://bendat.github.io/autometa/docs/migrating/from-autometa-v0#packages-that-are-gone-in-10) says what to use for each. The published versions stay on npm.

Dependencies a package listed and never imported are gone, so a project installs less:

- `@autometa/assertions`: `@autometa/cucumber-expressions`, `@autometa/injection`, `@autometa/scopes`, `@cucumber/cucumber-expressions` and `tslib`.
- `@autometa/cucumber-expressions`: `@autometa/app`, `@autometa/asserters`, `@autometa/datetime`, `@autometa/errors`, `@autometa/overloaded`, `@autometa/types`, `colorette`, `diff` and `luxon`.
- `@autometa/dto-builder`: `@autometa/injection`, `any-date-parser`, `class-validator` and `closest-match`.
- `@autometa/cli`: `@autometa/coordinator` and `@babel/code-frame`. `@autometa/scopes` and `@autometa/test-builder` are used only by its tests, so they are development dependencies.
- `@autometa/http`: `url-join-ts`.
- `@autometa/bind-decorator` and `@autometa/runner`: `tslib`, which only their type-check needs, is a development dependency.

Unused code is gone too: four empty or example-only files of `@autometa/gherkin` that no build or import reached, and helpers nothing called (`toBuilderConfig` and `getDecoratorDefaults` in `@autometa/dto-builder`, `NO_QUARANTINE` in `@autometa/executor`, and `isKnownBuiltInMarker` in `@autometa/http`). None was exported from a package's entry.
