---
"@autometa/project": minor
"@autometa/scopes": minor
---

`planProject` records the definition every step line of every feature binds to (`plan.bindings`, by feature uri and line: `{ step: id }`, `{ step: null }` for none, `{ rows }` for an outline step whose example rows bind differently, `{ unrecorded: true }` for one with more distinct example texts than the model keeps, which a worker matches itself), covering the whole project whatever the selection. A definitions manifest carries them as `model.bindings`, and `featureEntry` puts the feature's lines on its scope (`scope.bindings`, `RecordedBindings` in `@autometa/scopes`) for the test builder to run. A manifest that records bindings and has none for the feature a worker is registering is AM1010 (the feature was added after it was written). `getProject` takes a `model` you already hold, which the standalone runtime uses for the preflight's. New types: `RecordedStep`, `FeatureBindings`; `ScenarioStep.expansionsTruncated` marks a sampled outline step. A manifest path in AM1010 is shown with forward slashes.
