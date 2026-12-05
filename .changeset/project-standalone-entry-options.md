---
"@autometa/project": minor
---

feat(project): `getProject` and `featureEntry` take what a host that has already done part of the work knows

- `getProject({ loaded: { config, path } })` resolves from a config the caller has already loaded, so the config file is not searched for or run a second time. A manifest named by `AUTOMETA_MANIFEST` still wins.
- `getProject({ groups, modules })` and `loadProject({ groups, modules })` narrow the roots to the selected modules, as `-g` and `-m` do for a config with `modules.relativeRoots`. They do not change the model's selection.
- `featureEntry({ project })` and `featureEntrySync({ project })` use a project already read with `getProject`, so a manifest is read once per run instead of once per feature.
- `featureEntry({ fallbackEnvironment })` supplies the steps environment when the imported files export none at all, so a project with features and no step files can still report undefined steps. A group with no environment among several is still an error.
- The error for a feature with no steps environment now names the node and the groups that have one.
- `toGlobPatterns`, `toRelative`, `CODE_FALLBACK_GLOB` and `FEATURE_FALLBACK_GLOB` are exported from the package root, so a host expands a root entry the way the project does.
