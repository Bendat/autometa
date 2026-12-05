---
"@autometa/project": minor
"@autometa/scopes": minor
---

`planProject` records the definition every step line of every feature binds to (`plan.bindings`, by feature uri and line: `{ step: id }`, `{ step: null }` for none, `{ rows }` for an outline step whose example rows bind differently, `{ unrecorded: true }` for one with more distinct example texts than the model keeps, which a worker matches itself), covering the whole project whatever the selection. A definitions manifest carries them as `model.bindings`, and `featureEntry` puts the feature's lines on its scope (`scope.bindings`, `RecordedBindings` in `@autometa/scopes`) for the test builder to run. A feature the manifest does not list has no recorded bindings, and a worker matches its steps itself. `getProject` takes a `model` you already hold, which the standalone runtime uses for the preflight's. New types: `RecordedStep`, `FeatureBindings`; `ScenarioStep.expansionsTruncated` marks a sampled outline step. A manifest path in AM1010 is shown with forward slashes.

A manifest is now named `<rev>-<content hash>.json`: the `rev` and a hash of its own text. The preflight loads without fingerprints, so two runs over features that differ (a step added) share a `rev` while their recorded bindings differ, and a file named by the `rev` alone could be replaced under workers still reading it. Prune still treats the older `<rev>.json` files as manifests. A scenario's id is now derived from its line instead of the parser's per-parse random id, so loading the same file twice gives the same model, and so the same manifest.
