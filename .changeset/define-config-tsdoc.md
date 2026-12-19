---
"@autometa/config": patch
---

Every key `defineConfig` takes now explains itself in the editor: what it does, what it defaults to, a short example and a link to its section of the configuration reference. The comments sit on written-out input types (`ExecutorConfigInput` and the types under it), because TypeScript leaves a property's comment out of the declaration file for a type inferred from a schema, so a project that installs the package never saw them. A compile-time check keeps those types and the schemas accepting the same configs, and the configuration reference lists every key under a heading of its own group. Nothing about how a config is read or resolved changes.
