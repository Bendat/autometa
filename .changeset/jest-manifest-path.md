---
"@autometa/jest-transformer": minor
---

The Jest transformer now reads the project the way every Autometa runner will: a manifest named by `AUTOMETA_MANIFEST`, or the project resolved from the config in the test's own process. A feature loads only the step files its node can see, through Jest's own `require`, and nothing about the project is written into the generated module, so a cached transform never goes stale. Behaviour changes: `roots.steps` entries are expanded as the CLI and Vitest expand them (the earlier transformer required each entry as written, skipping globs and failing on folders without an index file); `stepScoping: "scoped"` now scopes, and each feature runs in its group's steps environment; a feature's uri is relative to the project root rather than Jest's `rootDir`; the config is read when the feature loads rather than when it is transformed.
