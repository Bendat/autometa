# @autometa/executor

The scenario runner behind Autometa's test-runner adapters: it resolves steps, applies hooks and timeouts, and executes a scenario.

## Public API

Import from `@autometa/executor`. This entry point follows semver.

### `onHostEnd(handler)`

Asks for `handler` to run once the host is done, not when one feature is. A feature's own `afterAll` runs when that
feature ends, but a host runs several features in one process (a Vitest or Jest test file, a Playwright worker's spec
file, the standalone run), and something that outlives a feature, such as the suite tree's worker and run fixtures, has
to wait for the last of them. `onHostEnd` is how a library asks for that.

```ts
import { onHostEnd } from "@autometa/executor";

let connection: Connection | undefined;

export function connect(): Connection {
  connection ??= open();
  // Called once per feature that uses the connection: registering the same function again is harmless.
  onHostEnd(async () => {
    await connection?.close();
    connection = undefined;
  });
  return connection;
}
```

The contract:

- Every feature registration adds one root-level `afterAll` that runs all registered handlers, in the order they were added. A handler is therefore called once per feature the file registered, and **may be called several times at the same time** (Vitest 1.x runs the hooks of a suite in parallel): make it idempotent, and share the work in flight, as `endCurrentEpoch` of the suite tree does.
- A handler is kept for the life of the process, so a later file of the same worker runs it again. It must do nothing when there is nothing to end.
- It runs after the host's last test, with a 60 second timeout.
- The handlers all run; failures are reported together.

## Internal subpath: `@autometa/executor/internal`

`@autometa/executor/internal` is **not public API** and carries **no semver promise**. It exists so other Autometa packages can reuse executor helpers without growing the public surface; it may change or disappear in any release, a patch included. Do not import it from your own code.

Today it holds `createStepArgumentMatcher`, the argument conversion a run applies before it calls a step handler. The CLI's `autometa verify` uses it to check transforms without running a scenario.

Under `moduleResolution: "node"` the subpath resolves through `typesVersions`; under `node16`, `nodenext` and `bundler` it resolves through `exports`.
