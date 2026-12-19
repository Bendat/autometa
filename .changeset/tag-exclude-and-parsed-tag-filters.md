---
"@autometa/config": minor
"@autometa/executor": minor
"@autometa/project": minor
"@autometa/cli": minor
"@autometa/jest-transformer": patch
---

`test.exclude` keeps scenarios out of a run whatever selects the rest, and `test.tagFilter` is checked by the real tag-expression parser (D-181).

Until now the first of `--tags`, `AUTOMETA_TAGS`, `CUCUMBER_FILTER_TAGS` and `test.tagFilter` that was set won outright, so `autometa run --tags @smoke` ran a scenario tagged `@smoke @wip` even when the config said `tagFilter: "not @wip"`. `test.exclude` is a tag expression (and an `environments.<name>.test.exclude` replaces it for a profile) that is ANDed as `not (<exclude>)` with whichever selection wins, so the same scenario is skipped on Vitest, Jest, Playwright and the built-in runtime alike. With no selection it is `not (<exclude>)` alone.

```ts
export default defineConfig({
  default: { runner: "vitest", roots: { features: ["features"], steps: ["steps"] }, test: { exclude: "@wip" } },
  environments: { nightly: { test: { exclude: "@wip or @flaky" } } },
});
```

`autometa run` and `autometa run --dry-run` print `[autometa] Excluding @wip (test.exclude)` before anything runs, and `autometa list` names it (a line in the text, an `exclude` key in the JSON, and `tags` is the joined expression). `autometa run --no-exclude` and `autometa list --no-exclude` drop it for one run, and say so (`[autometa] Not excluding @wip: --no-exclude`). `--no-exclude` reaches every host as `AUTOMETA_NO_EXCLUDE=1`, which `Config.resolve` and `loadProject` read from their environment and which `autometa steps`, `verify` and `env check` honour too. `autometa run` also records the exclusion in the manifest it hands a host.

`test.tagFilter` no longer has to start with `@` or `not @`: both keys are validated by `@cucumber/tag-expressions`, so `(@api or @ui) and not @wip` is accepted and `(@api or @ui` is refused when `defineConfig` runs, with the parser's message and the config path (`environments.ci.test.exclude`). A selection or an exclusion that does not parse at run time is still AM1206 (exit code 2) and names where it came from; the new source is `test.exclude in the config`.

`@autometa/config` adds `composeTagExpression`, `tagExpressionProblem`, `resolveNoExclude`, `NO_EXCLUDE_ENV_VAR` and the `noExclude` option of `Config.resolve`; it now depends on `@cucumber/tag-expressions`. `@autometa/project`'s `loadProject` takes a `noExclude` option and, as it already did for the profile, reads `AUTOMETA_TAGS`, `CUCUMBER_FILTER_TAGS` and `AUTOMETA_NO_EXCLUDE` from its `env` option instead of the process's. The conformance kit gains four projects (`behaviour/tag-exclude`, `tag-exclude-dropped`, `tag-exclude-profile`, `tag-filter-brackets`) that every host must agree on. The Jest transformer's cache key includes `AUTOMETA_NO_EXCLUDE`.
