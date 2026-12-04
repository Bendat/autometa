---
"@autometa/project": minor
---

Add the project manifest and the runtime a test runner uses to read it. `loadProject` resolves a project from its config, optionally importing step files and parsing features. `writeManifest` and `readManifest` write and read the model as JSON in the cache folder. `getProject` (from `@autometa/project/runtime`) reads the manifest named by `AUTOMETA_MANIFEST`, or resolves the project in-process when there is none. `featureEntry` registers one feature: it places it on its node, imports the step files that node can see with the host's loader, and builds the plan. `bind` checks the registered steps against the manifest. Adds codes AM1010 (stale manifest) and AM1011 (unreadable manifest), both exit code 3. `ProjectModel` gains `config.data`, `files`, `hooks`, `profile` and `definitions`. `@autometa/project/testing` holds the conformance kit. No existing export changes.
