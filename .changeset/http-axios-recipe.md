---
"@autometa/http": major
"@autometa/autometa": major
---

The axios transport is no longer shipped. `createAxiosTransport` and the `AxiosLike`, `AxiosRequestConfigLike` and `AxiosResponseLike` types are removed from `@autometa/http`, and so from the `@autometa/autometa/http` mirror. The fetch transport is the only one that ships, and `@autometa/http` no longer depends on axios for anything it ships. The axios transport is a recipe: its code is in the HTTP client reference under Transports, to copy into a project that wants an existing axios instance or Node stream semantics.

Breaking: an `import { createAxiosTransport } from "@autometa/http"` (or from `@autometa/autometa`) no longer compiles. Copy the recipe into the project, import it from there, and pass the same axios instance as before.
