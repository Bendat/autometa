---
"@autometa/dto-builder": minor
---

Add `buildSync(options?)` (and `factory.defaultSync(options?)`), which return `T` synchronously and throw a clear `TypeError` if a validator or default factory is asynchronous. Fluent builder methods (`set`, `assign`, `append`, property setters, `derive`, ...) now return a builder type that retains the custom methods added with `extend({ methods })`, `this` inside those methods is now typed as the builder, and `extend({ methods })` now infers the method types (previously they were inferred as `never`).
