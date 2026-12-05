---
"@autometa/project": minor
---

feat(project): `loadProject` and `loadProjectSync` take a `tags` option

`tags` overrides `test.tagFilter` in the resolved config, as `autometa run --tags` does, so a manifest written from a load carries the filter the run uses. Without it the load reads `AUTOMETA_TAGS` and `CUCUMBER_FILTER_TAGS` as before.
