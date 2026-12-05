---
"@autometa/vitest-plugins": minor
---

The Vitest plugin now reads the project the way every Autometa runner will: a manifest named by `AUTOMETA_MANIFEST`, or the project resolved from the config in the worker. A feature loads only the step files its node can see, through Vite's own loaders. Behaviour is unchanged for existing projects (checked against the previous transform over the conformance kit, with and without a manifest). The previous transform is kept for one minor release: pass `autometa({ legacy: true })` or set `AUTOMETA_VITEST_LEGACY=1`. A feature's uri is now relative to the project root rather than the Vite root. Adds the `@autometa/vitest-plugins` runtime module the generated code imports.
