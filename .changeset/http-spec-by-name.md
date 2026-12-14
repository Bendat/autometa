---
"@autometa/http": minor
"@autometa/openapi": minor
"@autometa/project": minor
"@autometa/autometa": minor
"@autometa/playwright-executor": patch
---

An HTTP client takes its OpenAPI spec by name. `httpClient({ baseUrl, spec: "cafe" })`, `HTTP.create({ spec: "cafe" })`, `http.withSpec("cafe")` and the `spec` and `specs` of `defineHttpSteps` accept the name the config gives the spec in `openapi.specs`, in place of a spec object. The file is read relative to the project's folder, with the `validate` setting the config gives it, once per process, when the client makes its first call (`await http.resolveSpec()` reads it sooner; `http.getSpecName()` returns the name). A call counts toward the spec's coverage exactly as with a spec object, because both hash the file the same way. A spec object still works.

A name the config does not have is the new `AM4112`, which lists the specs the config does have and the nearest name; a config with no `openapi.specs` gives the same code with a hint. The name is a plain string for now: generated spec-name types are a later idea. `@autometa/http` reads `@autometa/openapi` for this as an optional peer, so a project that never names a spec loads nothing new.

`@autometa/openapi` exports `selectConfiguredSpecs` and `loadConfiguredSpec`, the resolution of `openapi.specs` that `autometa coverage openapi`, `autometa generate openapi` and the client now share, with the same messages as before. It no longer lists `@autometa/http` as a dev dependency. `@autometa/project` records the config's `openapi.specs` with the project's folder (`recordProjectRoot(root, specs)`) on every host, before the step files load.

The shared state `@autometa/project/root` is now at version 2, because it carries `openapi.specs`. Its owner and its readers (`@autometa/http`, `@autometa/playwright-executor`) move together: a process that holds a copy of an older release fails with AM1021 instead of reading a config with no specs.
