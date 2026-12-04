/**
 * Playbook: posting Brew Buddy orders built with a DTO builder.
 *
 * Scenarios: features/dto-builder/order-request-builder.feature
 * Builder:   src/builders/order-request.builder.ts
 */
import { Then, When, ensure } from "../step-definitions";
import {
  DEFAULT_ORDER_ITEM,
  menuCheckedOrderRequest,
  oatFlatWhiteFor,
  orderRequest,
} from "../builders/order-request.builder";
import { extractErrorStatus, performRequest } from "../utils/http";
import type { BrewBuddyWorld } from "../world";
import type { MenuItem, Order, OrderInput } from "../../../.api/src/types/domain.js";

/** The request body posted in the current scenario, keyed by world. */
const postedBodies = new WeakMap<BrewBuddyWorld, OrderInput>();

async function postOrder(world: BrewBuddyWorld, body: OrderInput): Promise<void> {
  postedBodies.set(world, body);
  try {
    await performRequest(world, "post", "/orders", { body });
  } catch (error) {
    // The example client throws for 4xx/5xx; keep the response for assertions.
    if (extractErrorStatus(world) === undefined) {
      throw error;
    }
  }
}

function postedBody(world: BrewBuddyWorld): OrderInput {
  return ensure(postedBodies.get(world), { label: "posted order body" }).toBeDefined().value;
}

function createdOrder(world: BrewBuddyWorld): Order {
  ensure.response.hasStatus(201);
  return world.app.lastResponseBody as Order;
}

function loadMenu(world: BrewBuddyWorld) {
  return async (): Promise<MenuItem[]> => {
    const response = await world.app.request("get", "/menu");
    return (response.data as { items: MenuItem[] }).items;
  };
}

/** Plain try/catch so the check does not depend on any matcher under test. */
function captureThrown(action: () => unknown): unknown {
  try {
    action();
  } catch (error) {
    return error;
  }
  throw new Error("Expected the call to throw, but it returned normally");
}

// --- buildSync ---------------------------------------------------------------

When(
  "I post the oat Flat White order built synchronously for {string}",
  async (email: string, world: BrewBuddyWorld) => {
    // oatFlatWhiteFor is a synchronous helper built on buildSync().
    await postOrder(world, oatFlatWhiteFor(email));
  }
);

When(
  "I post an order for {string} built by chaining custom and generated methods",
  async (email: string, world: BrewBuddyWorld) => {
    // Custom methods (drink, andDrink, withMilk, paidBy) interleave with the
    // generated property setter (loyaltyEmail) and helper (append) without
    // casts, and buildSync() returns OrderInput.
    const body = orderRequest
      .create()
      .drink("Flat White", { size: "12oz" })
      .loyaltyEmail(email)
      .andDrink("Espresso")
      .append("items", { name: "Espresso", shots: 2 })
      .withMilk("whole")
      .paidBy("tap")
      .buildSync();

    await postOrder(world, body);
  }
);

When("I post the default order request", async (world: BrewBuddyWorld) => {
  await postOrder(world, orderRequest.defaultSync());
});

Then(
  "building an order with no items using buildSync throws {string}",
  (message: string) => {
    // A synchronous validator error surfaces directly from buildSync().
    const error = captureThrown(() => orderRequest.create().items([]).buildSync());
    ensure(error).toBeInstanceOf(Error).prop("message").toStrictEqual(message);
  }
);

When("I post an order with no items built with skipValidation", async (world: BrewBuddyWorld) => {
  // skipValidation builds a deliberately invalid body to test the API's own validation.
  await postOrder(world, orderRequest.create().items([]).buildSync({ skipValidation: true }));
});

// --- build() with an asynchronous validator ----------------------------------

When(
  "I post a menu-checked order for {string} built with build\\()",
  async (drink: string, world: BrewBuddyWorld) => {
    const body = await menuCheckedOrderRequest(loadMenu(world)).create().drink(drink).withMilk("oat").build();
    await postOrder(world, body);
  }
);

Then(
  "building a menu-checked order for {string} with build\\() rejects with {string}",
  async (drink: string, message: string, world: BrewBuddyWorld) => {
    let rejection: unknown;
    try {
      await menuCheckedOrderRequest(loadMenu(world)).create().drink(drink).build();
    } catch (error) {
      rejection = error;
    }
    ensure(rejection, { label: "build() rejection" }).toBeInstanceOf(Error).prop("message").toStrictEqual(message);
  }
);

Then(
  "building a menu-checked order with buildSync throws a TypeError that points to build\\()",
  (world: BrewBuddyWorld) => {
    const error = captureThrown(() =>
      menuCheckedOrderRequest(loadMenu(world)).create().drink("Flat White").buildSync()
    );
    ensure(error).toBeInstanceOf(TypeError).prop("message").toStrictEqual(
      "buildSync() cannot be used because the validator returned a promise. Use build() and await the result, or pass { skipValidation: true }."
    );
  }
);

// --- Outcomes ------------------------------------------------------------------

Then("the API accepts the built order", (world: BrewBuddyWorld) => {
  const order = createdOrder(world);
  ensure(order.items, { label: "created order items" }).toEqual(postedBody(world).items);
});

Then("the created order belongs to loyalty member {string}", (email: string, world: BrewBuddyWorld) => {
  ensure(createdOrder(world).loyaltyEmail, { label: "loyalty email" }).toStrictEqual(email);
});

Then(
  "the created order is {string} with {int} items",
  (status: string, count: number, world: BrewBuddyWorld) => {
    const order = createdOrder(world);
    ensure(order.status, { label: "order status" }).toStrictEqual(status);
    ensure(order.items, { label: "created order items" }).toHaveLength(count);
  }
);

Then("the created order contains only the default drink", (world: BrewBuddyWorld) => {
  ensure(createdOrder(world).items, { label: "created order items" }).toEqual([DEFAULT_ORDER_ITEM]);
});

Then(
  "the API rejects the built order with status {int} and reason {string}",
  (status: number, reason: string, world: BrewBuddyWorld) => {
    ensure.response.hasStatus(status);
    ensure(world.app.lastResponseBody, { label: "error body" }).toEqual({
      error: "VALIDATION_ERROR",
      reason,
    });
  }
);
