/**
 * Playbook: posting Brew Buddy orders built with a DTO builder.
 *
 * Scenarios: features/dto-builder/order-request-builder.feature
 * Builder:   src/builders/order-request.builder.ts
 */
import { Then, When } from "../suite";
import { ensure } from "@autometa/autometa";
import {
  DEFAULT_ORDER_ITEM,
  menuCheckedOrderRequest,
  oatFlatWhiteFor,
  orderRequest,
} from "../builders/order-request.builder";
import { extractErrorStatus, performRequest } from "../utils/http";
import type { World } from "../suite";
import { recall } from "../world";
import type { MenuItem, Order, OrderInput } from "../../../.api/src/types/domain.js";
import { requireResponse } from "../utils/assertions";

async function postOrder(world: World, body: OrderInput): Promise<void> {
  world.state.postedOrderBody = body;
  try {
    await performRequest(world, "post", "/orders", { body });
  } catch (error) {
    // The example client throws for 4xx/5xx; keep the response for assertions.
    if (extractErrorStatus(world) === undefined) {
      throw error;
    }
  }
}

function postedBody(world: World): OrderInput {
  return ensure(recall(world.state, "postedOrderBody"), { label: "posted order body" }).toBeDefined().value;
}

function createdOrder(world: World): Order {
  world.ensure(requireResponse(world.app.client)).toHaveStatus(201);
  return world.app.client.lastResponseBody as Order;
}

function loadMenu(world: World) {
  return async (): Promise<MenuItem[]> => {
    const response = await world.app.client.request("get", "/menu");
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
  async (email: string, world: World) => {
    // oatFlatWhiteFor is a synchronous helper built on buildSync().
    await postOrder(world, oatFlatWhiteFor(email));
  }
);

When(
  "I post an order for {string} built by chaining custom and generated methods",
  async (email: string, world: World) => {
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

When("I post the default order request", async (world: World) => {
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

When("I post an order with no items built with skipValidation", async (world: World) => {
  // skipValidation builds a deliberately invalid body to test the API's own validation.
  await postOrder(world, orderRequest.create().items([]).buildSync({ skipValidation: true }));
});

// --- build() with an asynchronous validator ----------------------------------

When(
  "I post a menu-checked order for {string} built with build\\()",
  async (drink: string, world: World) => {
    const body = await menuCheckedOrderRequest(loadMenu(world)).create().drink(drink).withMilk("oat").build();
    await postOrder(world, body);
  }
);

Then(
  "building a menu-checked order for {string} with build\\() rejects with {string}",
  async (drink: string, message: string, world: World) => {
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
  (world: World) => {
    const error = captureThrown(() =>
      menuCheckedOrderRequest(loadMenu(world)).create().drink("Flat White").buildSync()
    );
    ensure(error).toBeInstanceOf(TypeError).prop("message").toStrictEqual(
      "buildSync() cannot be used because the validator returned a promise. Use build() and await the result, or pass { skipValidation: true }."
    );
  }
);

// --- Outcomes ------------------------------------------------------------------

Then("the API accepts the built order", (world: World) => {
  const order = createdOrder(world);
  ensure(order.items, { label: "created order items" }).toEqual(postedBody(world).items);
});

Then("the created order belongs to loyalty member {string}", (email: string, world: World) => {
  ensure(createdOrder(world).loyaltyEmail, { label: "loyalty email" }).toStrictEqual(email);
});

Then(
  "the created order is {string} with {int} items",
  (status: string, count: number, world: World) => {
    const order = createdOrder(world);
    ensure(order.status, { label: "order status" }).toStrictEqual(status);
    ensure(order.items, { label: "created order items" }).toHaveLength(count);
  }
);

Then("the created order contains only the default drink", (world: World) => {
  ensure(createdOrder(world).items, { label: "created order items" }).toEqual([DEFAULT_ORDER_ITEM]);
});

Then(
  "the API rejects the built order with status {int} and reason {string}",
  (status: number, reason: string, world: World) => {
    world.ensure(requireResponse(world.app.client)).toHaveStatus(status);
    ensure(world.app.client.lastResponseBody, { label: "error body" }).toEqual({
      error: "VALIDATION_ERROR",
      reason,
    });
  }
);
