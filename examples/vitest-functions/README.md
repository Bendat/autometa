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


## Playbook: building API request bodies with a DTO builder

`features/dto-builder/order-request-builder.feature` posts orders to the Brew
Buddy API using the builder in `src/builders/order-request.builder.ts` (steps:
`src/steps/order-request-builder.ts`). This package also reads its own
`features/` directory next to the shared catalogue, see `vitest.config.ts` and
`autometa.config.ts`.

### What this demonstrates

| Scenario | Behaviour |
| --- | --- |
| buildSync builds a request body in a synchronous helper | `buildSync()` returns the DTO directly, so a plain synchronous helper can build the body |
| Custom and generated builder methods chain in any order | Custom methods from `extend({ methods })` stay available after generated setters (`loyaltyEmail`) and helpers (`append`), with no casts |
| defaultSync builds the default request body | `factory.defaultSync()` is the synchronous counterpart of `default()` |
| buildSync surfaces validation errors and skipValidation bypasses them | A synchronous validator throws straight out of `buildSync()`; `{ skipValidation: true }` builds a deliberately invalid body to test the API's own validation (422) |
| build() still awaits an asynchronous validator | `await build()` runs an async validator that checks the live menu |
| build() rejects when the asynchronous validator fails | The async validator's error becomes the rejection of `build()` |
| buildSync refuses to run an asynchronous validator | `buildSync()` throws a `TypeError` that points to `build()` instead of returning a promise |

`src/type-tests/order-request-builder.test-d.ts` holds the type-level
guarantees and is checked by `pnpm type-check`: each step of a
custom → generated → custom chain keeps the full builder type, `buildSync()`
returns `OrderInput` while `build()` returns `MaybePromise<OrderInput>`, and
wrong-typed values (to generated setters, `set`, or custom methods) or
undefined methods are compile errors.

Minimal adoption code:

```ts
import { DtoBuilder } from "@autometa/core/dto";

export const orderRequest = DtoBuilder.forInterface<OrderInput>({
  defaults: { items: () => [{ name: "Espresso" }] },
  validator: (order) => {
    if (order.items.length === 0) throw new Error("An order request needs at least one item");
  },
}).extend({
  methods: {
    drink(name: string) {
      return this.items([{ name }]); // `this` is the typed builder
    },
    paidBy(method: PaymentMethod) {
      return this.payment({ method });
    },
  },
});

// Synchronous: no await needed
const body = orderRequest.create().drink("Flat White").loyaltyEmail(email).paidBy("tap").buildSync();

// Asynchronous validators still go through build()
const checked = await orderRequest.extend({ validator: checkMenu }).create().drink("Flat White").build();
```
