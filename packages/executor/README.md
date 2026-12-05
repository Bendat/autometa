# @autometa/executor

The scenario runner behind Autometa's test-runner adapters: it resolves steps, applies hooks and timeouts, and executes a scenario.

## Public API

Import from `@autometa/executor`. This entry point follows semver.

## Internal subpath: `@autometa/executor/internal`

`@autometa/executor/internal` is **not public API** and carries **no semver promise**. It exists so other Autometa packages can reuse executor helpers without growing the public surface; it may change or disappear in any release, a patch included. Do not import it from your own code.

Today it holds `createStepArgumentMatcher`, the argument conversion a run applies before it calls a step handler. The CLI's `autometa verify` uses it to check transforms without running a scenario.

Under `moduleResolution: "node"` the subpath resolves through `typesVersions`; under `node16`, `nodenext` and `bundler` it resolves through `exports`.
