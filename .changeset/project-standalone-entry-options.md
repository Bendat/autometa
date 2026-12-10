---
"@autometa/project": minor
---

feat(project): `getProject` and `featureEntry` take what a host that has already done part of the work knows

- `getProject({ loaded: { config, path } })` resolves from a config the caller has already loaded, so the config file is not searched for or run a second time. A manifest named by `AUTOMETA_MANIFEST` still wins.
- `getProject({ groups, modules })` and `loadProject({ groups, modules })` narrow the roots to the selected modules, as `-g` and `-m` do for a config with `modules.relativeRoots`. They do not change the model's selection.
- `featureEntry({ project })` and `featureEntrySync({ project })` use a project already read with `getProject`, so a manifest is read once per run instead of once per feature.
- `featureEntry({ executor })` supplies what builds a feature's environment when the imported files made no suite tree, so a project with features and no step files can still report undefined steps. Without it that feature stops with `AM2506`.
- `toGlobPatterns`, `toRelative`, `CODE_FALLBACK_GLOB` and `FEATURE_FALLBACK_GLOB` are exported from the package root, so a host expands a root entry the way the project does.
