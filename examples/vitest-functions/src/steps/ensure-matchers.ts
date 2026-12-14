/**
 * Playbook: ensure matchers on real Brew Buddy API responses.
 *
 * Scenarios: features/assertions/ensure-matchers.feature
 *
 * Each step shows one matcher the way a suite would use it. The failure steps
 * capture the EnsureError the matcher raises (see utils/expect-failure.ts) and
 * check the message a reader would see when the assertion fails for real.
 */
import { HTTPError } from "@autometa/http";

import { Given, Then, When, tableOf } from "../suite";
import { ensure } from "@autometa/autometa";
import { requireResponse } from "../utils/assertions";
import {
  assertFailureShape,
  captureEnsureFailure,
  captureEnsureFailureAsync,
} from "../utils/expect-failure";
import { performRequest } from "../utils/http";
import type { World } from "../suite";
import { recall } from "../world";
import type { Order } from "../../../.api/src/types/domain.js";

const UNKNOWN_TICKET = "no-such-ticket";

function placedOrder(world: World): Order {
  return ensure(recall(world.state, "order"), { label: "placed order" }).toBeDefined().value;
}

Given(
  "I place an ensure playbook order for a {string} with {string} milk",
  async (drink: string, milk: string, world: World) => {
    await performRequest(world, "post", "/orders", {
      body: { items: [{ name: drink, milk }] },
    });
    world.ensure(requireResponse(world.app.client)).toHaveStatus(201);
    world.app.memory.rememberOrder(world.app.client.lastResponseBody as Order);
  }
);

// --- toMatchObject -----------------------------------------------------------

Then(
  "the order body partially matches a queued {string} with {string} milk",
  (drink: string, milk: string, world: World) => {
    // Only the listed keys are compared; id, ticket, total and timestamps are
    // ignored. Arrays are matched element by element (same length).
    ensure(world.app.client.lastResponseBody).toMatchObject({
      status: "queued",
      items: [{ name: drink, milk }],
      history: [{ status: "queued" }],
    });
  }
);

Then(
  "expecting the order body to be {string} fails with a diff against {string}",
  (expected: string, actual: string, world: World) => {
    const failure = captureEnsureFailure(() =>
      ensure(world.app.client.lastResponseBody, { label: "order body" }).toMatchObject({
        status: expected,
      })
    );

    assertFailureShape(failure, {
      matcher: "toMatchObject",
      includes: [
        "ensure(received).toMatchObject(expected)",
        "Object does not match the provided subset",
        "- Expected",
        "+ Received",
        `-   "status": "${expected}"`,
        `+   "status": "${actual}"`,
      ],
    });
  }
);

// --- toHaveProperty ----------------------------------------------------------

Then("the order body has these properties", { table: tableOf({ path: "string", value: "string" }) }, (world) => {
  const rows = world.table.hashes();
  const body = world.app.client.lastResponseBody;
  for (const row of rows) {
    // Dot/bracket paths reach into nested objects and arrays.
    ensure(body).toHaveProperty(row.path, row.value);
  }
});

Then(
  "the order body has a {string} property",
  (path: string, world: World) => {
    // Without a second argument only presence is checked.
    ensure(world.app.client.lastResponseBody).toHaveProperty(path);
  }
);

Then(
  "the order body has no {string} property",
  (path: string, world: World) => {
    ensure(world.app.client.lastResponseBody).not.toHaveProperty(path);
  }
);

Then(
  "the order status can be read with the key path history, 0, status",
  (world: World) => {
    // Key arrays avoid any parsing; use them for keys that contain dots.
    ensure(world.app.client.lastResponseBody).toHaveProperty(["history", 0, "status"], "queued");
  }
);

Then(
  "expecting {string} to be {string} fails showing the actual value {string}",
  (path: string, expected: string, actual: string, world: World) => {
    const failure = captureEnsureFailure(() =>
      ensure(world.app.client.lastResponseBody).toHaveProperty(path, expected)
    );

    assertFailureShape(failure, {
      matcher: "toHaveProperty",
      includes: [
        `Property "${path}" does not have the expected value`,
        `Expected: "${expected}"`,
        `Received (at "${path}"): "${actual}"`,
      ],
    });
  }
);

Then(
  "expecting a {string} property fails because it does not exist",
  (path: string, world: World) => {
    const failure = captureEnsureFailure(() =>
      ensure(world.app.client.lastResponseBody).toHaveProperty(path)
    );

    assertFailureShape(failure, {
      matcher: "toHaveProperty",
      includes: [`Expected property "${path}" to exist`, "Received object:"],
    });
  }
);

// --- rejects.toThrow ---------------------------------------------------------

When(
  "fetching an unknown order rejects with an HTTPError",
  async (world: World) => {
    // The example client throws HTTPError for any status >= 400. Passing the
    // class narrows the chain value to HTTPError, so the chain can keep going.
    const rejection = await ensure(
      world.app.client.perform("get", `/orders/${UNKNOWN_TICKET}`)
    ).rejects.toThrow(HTTPError);

    rejection.toHaveProperty("response.status", 404);
  }
);

Then(
  "the rejection reason says {string}",
  async (reason: string, world: World) => {
    // A substring and a RegExp are accepted as well as an error class.
    await ensure(world.app.client.perform("get", `/orders/${UNKNOWN_TICKET}`)).rejects.toThrow(
      "Request failed with status 404"
    );
    await ensure(() => world.app.client.perform("get", `/orders/${UNKNOWN_TICKET}`)).rejects.toThrow(
      /status 4\d\d$/
    );

    ensure(world.app.client.lastError).toBeInstanceOf(HTTPError).toMatchObject({
      response: { status: 404, data: { error: "NOT_FOUND", reason } },
    });
  }
);

Then("fetching the placed order does not reject", async (world: World) => {
  const { ticket } = placedOrder(world);
  await ensure(world.app.client.perform("get", `/orders/${ticket}`)).not.rejects.toThrow();
});

Then(
  "expecting fetching the placed order to reject fails because it resolved",
  async (world: World) => {
    const { ticket } = placedOrder(world);
    const failure = await captureEnsureFailureAsync(() =>
      ensure(world.app.client.perform("get", `/orders/${ticket}`)).rejects.toThrow(HTTPError)
    );

    assertFailureShape(failure, {
      matcher: "rejects.toThrow",
      includes: [
        "ensure(received).rejects.toThrow(expected)",
        "Expected promise to reject, but it resolved",
        'Expected: "instance of HTTPError"',
      ],
    });
  }
);

// --- toThrow -----------------------------------------------------------------

Then(
  "reading the last response throws {string}",
  (message: string, world: World) => {
    // A failed request clears the recorded response, so this guard throws.
    ensure(() => requireResponse(world.app.client)).toThrow(message);
    ensure(() => requireResponse(world.app.client)).toThrow(/for the current scenario\.$/);
  }
);

Then(
  "expecting reading the last response to throw fails because it returned normally",
  (world: World) => {
    const failure = captureEnsureFailure(() => ensure(() => requireResponse(world.app.client)).toThrow());

    assertFailureShape(failure, {
      matcher: "toThrow",
      includes: [
        "ensure(received).toThrow(expected)",
        "Expected function to throw, but it returned normally",
      ],
    });
  }
);

// --- toBe on literal unions --------------------------------------------------

Then(
  "the placed order status is {string}",
  (status: string, world: World) => {
    // Order["status"] is a literal union and `status` is a plain string from
    // the step text. toBe accepts the widened primitive, so no cast is needed.
    ensure(placedOrder(world).status).toBe(status);
  }
);

Then(
  "the placed order status is not {string}",
  (status: string, world: World) => {
    ensure(placedOrder(world).status).not.toBe(status);
  }
);

Then(
  "the last response status is {int}",
  (status: number, world: World) => {
    // HTTPResponse#status is a numeric literal union (100..599); a plain
    // number from {int} compiles against it.
    ensure(requireResponse(world.app.client).status).toBe(status);
  }
);
