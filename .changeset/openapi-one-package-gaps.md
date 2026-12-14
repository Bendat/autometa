---
"@autometa/openapi": minor
"@autometa/autometa": patch
---

fix(openapi): work from `@autometa/autometa` alone, under Jest, and with `createSpec`

- `autometa generate openapi` writes code that imports from `@autometa/autometa/openapi`, not `@autometa/openapi`, so a project that installs only `@autometa/autometa` and a host package can compile and run it. Regenerate to pick it up: `autometa generate openapi` rewrites the two import lines, and `--check` reports the files as changed until you do.
- `loadSpec` no longer fails under Jest with `ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING_FLAG`. The ES-module-only library that bundles a spec's files is now bundled into the package instead of loaded with a dynamic `import()`, so it loads the same on every host and every Node version the package supports.
- `computeSpecHash(document)` is exported (and so from `@autometa/autometa/openapi`): the `sha256:` hash `loadSpec` gives a spec and `autometa coverage openapi` matches recorded calls on. `createSpec` computes it when it is not given a `hash`, so a project that builds its spec with `createSpec` from a document it reads itself needs no hashing code of its own.
