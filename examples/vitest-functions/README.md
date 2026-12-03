# Vitest Functions Example

This package demonstrates how to exercise the Brew Buddy feature catalogue with the Autometa CLI and a custom Vitest-backed step harness.

## Running the feature suite

1. Ensure the Brew Buddy API is running locally (see `examples/.api`).
2. Build the Autometa CLI once so the `autometa` binary is available:
   ```sh
   pnpm --filter @autometa/cli run build
   ```
3. Execute the feature specifications from this package directory:
   ```sh
   pnpm --filter @autometa/examples-vitest-functions exec autometa run
   ```
   The CLI will pick up `autometa.config.ts`, register the Brew Buddy steps, and execute the feature files in `examples/.features`.

Use `pnpm run features` inside this package for a shorthand command.

## Playbook: ensure matchers on API responses

`features/assertions/ensure-matchers.feature` runs against the Brew Buddy API
together with the shared catalogue (this package also reads its own
`features/` directory, see `vitest.config.ts` and `autometa.config.ts`). The
step code is in `src/steps/ensure-matchers.ts`.

### What this demonstrates

| Scenario | Behaviour |
| --- | --- |
| toMatchObject passes on a partial match of the order body | Only the listed keys are compared; nested arrays are matched element by element |
| toMatchObject fails with a diff when the body differs | The failure names the matcher and shows an Expected/Received diff of the mismatching key |
| toHaveProperty checks nested paths and values | `"items[0].milk"` style paths, key-array paths, presence-only checks and `.not` |
| toHaveProperty explains a wrong value and a missing path | Failures name the path and show the value found there, or say that it does not exist |
| rejects.toThrow captures the HTTP error from a 404 | Passing an error class narrows the chain to that error so you can keep asserting; substrings and RegExps also work |
| rejects.toThrow fails when the request succeeds | `.not.rejects.toThrow()` asserts a call resolves; the positive form fails with "Expected promise to reject, but it resolved" |
| toThrow guards a synchronous helper | `toThrow(substring)` and `toThrow(RegExp)` on a function that throws |
| toThrow fails when the function returns normally | The failure says the function returned normally |
| toBe compares literal-union values with plain step values | `ensure(order.status).toBe(status)` where `status` is a `string` step argument, with no cast |

Failure scenarios use `src/utils/expect-failure.ts`: it captures the
`EnsureError` a matcher throws and checks its matcher name and message
fragments, so a change to the failure output fails the scenario.

`src/type-tests/ensure-equality.test-d.ts` holds the type-level guarantees for
`toBe` and is checked by `pnpm type-check`: comparisons against a widened
primitive must compile, and a different primitive or a mismatched object shape
must still be a compile error.

Minimal adoption code:

```ts
import { HTTPError } from "@autometa/http";

// Partial body match and nested property checks
ensure(response.data).toMatchObject({ status: "queued", items: [{ name: "Flat White" }] });
ensure(response.data).toHaveProperty("items[0].milk", "oat");

// A client call that should fail; the chain continues with the HTTPError
const rejection = await ensure(client.get()).rejects.toThrow(HTTPError);
rejection.toHaveProperty("response.status", 404);

// A synchronous guard
ensure(() => requireResponse(world)).toThrow("No HTTP response recorded");

// Literal union vs a plain string, no cast needed
ensure(order.status).toBe(statusFromStep);
```

## Architecture Notes

### World State & Services

The global `BrewBuddyWorld` object is kept lean. Complex state management is delegated to specialized services like `BrewBuddyStreamManager`.

- **BrewBuddyStreamManager**: Handles Server-Sent Events (SSE) connections, buffering events, warnings, and errors. It encapsulates the logic for waiting for specific events or counts, keeping the World object focused on high-level coordination.

### Utilities

- **`src/utils/json.ts`**: Provides robust JSON path resolution and value coercion, used for verifying API response structures.
- **`src/utils/assertions.ts`**: Wraps `@autometa/assertions` to provide domain-specific assertion helpers, such as `requireResponse` and path-based expectations.
- **`src/utils/sse.ts`**: A lightweight SSE client implementation that supports waiting for events and handling stream lifecycle.

### Testing

Unit tests for the utility modules are located in `src/utils/__test__/`. Run them with:

```sh
pnpm test
```

