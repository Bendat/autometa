/**
 * Playbook: posting Brew Buddy orders built with `Builder`.
 *
 * Scenarios: features/dto-builder/order-request-builder.feature
 * Builder:   src/builders/order-request.builder.ts
 */
import { Then, When, tableOf } from "../suite";
import { ensure } from "@autometa/autometa";
import {
  DEFAULT_ORDER_ITEM,
  OrderRequestBuilder,
  assertOnTheMenu,
  assertValidOrder,
  oatFlatWhiteFor,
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

// --- build() ------------------------------------------------------------------

When(
  "I post the oat Flat White order built synchronously for {string}",
  async (email: string, world: World) => {
    // oatFlatWhiteFor is a plain synchronous helper: build() returns the body itself.
    await postOrder(world, oatFlatWhiteFor(email));
  }
);

When(
  "I post an order for {string} built by chaining variants, with and edit",
  async (email: string, world: World) => {
    // Variants (drink, andDrink, withMilk, paidBy) are built from with and edit, so they chain with
    // them in any order, and each call returns an OrderRequestBuilder.
    const body = new OrderRequestBuilder()
      .drink("Flat White", { size: "12oz" })
      .with({ loyaltyEmail: email })
      .andDrink("Espresso")
      .edit((order) => {
        order.items.push({ name: "Espresso", shots: 2 });
      })
      .withMilk("whole")
      .paidBy("tap")
      .build();

    await postOrder(world, body);
  }
);

When("I post the default order request", async (world: World) => {
  await postOrder(world, new OrderRequestBuilder().build());
});

Then("two builds of one builder are separate copies, and the defaults are untouched", () => {
  const builder = new OrderRequestBuilder();
  const first = builder.build();
  first.items[0]!.name = "Changed";
  first.items.push({ name: "Extra" });
  ensure(builder.build().items, { label: "a second build" }).toEqual([DEFAULT_ORDER_ITEM]);
  ensure(new OrderRequestBuilder().build().items, { label: "a new builder's build" }).toEqual([DEFAULT_ORDER_ITEM]);
});

// --- a check is a plain function ----------------------------------------------

Then("checking an order with no items throws {string}", (message: string) => {
  const error = captureThrown(() => assertValidOrder(new OrderRequestBuilder().with({ items: [] }).build()));
  ensure(error).toBeInstanceOf(Error).prop("message").toStrictEqual(message);
});

When("I post an order with no items built without the check", async (world: World) => {
  // Nothing in the builder refuses an invalid body, so a scenario can test the API's own validation.
  await postOrder(world, new OrderRequestBuilder().with({ items: [] }).build());
});

// --- an asynchronous check ----------------------------------------------------

When("I post a menu-checked order for {string}", async (drink: string, world: World) => {
  const body = new OrderRequestBuilder().drink(drink).withMilk("oat").build();
  await assertOnTheMenu(body, loadMenu(world));
  await postOrder(world, body);
});

Then(
  "checking a menu order for {string} rejects with {string}",
  async (drink: string, message: string, world: World) => {
    let rejection: unknown;
    try {
      await assertOnTheMenu(new OrderRequestBuilder().drink(drink).build(), loadMenu(world));
    } catch (error) {
      rejection = error;
    }
    ensure(rejection, { label: "the menu check's rejection" }).toBeInstanceOf(Error).prop("message").toStrictEqual(message);
  }
);

// --- a table feeds with(row) --------------------------------------------------

When(
  "I post one order for each of these loyalty members:",
  { table: tableOf({ loyaltyEmail: "string" }) },
  async (world) => {
    // A typed row is a Partial<OrderInput> when its columns are the contract's fields, so with(row) takes it.
    const emails: string[] = [];
    for (const row of world.table.hashes()) {
      await postOrder(world, new OrderRequestBuilder().with(row).build());
      emails.push(createdOrder(world).loyaltyEmail ?? "");
    }
    world.state.createdLoyaltyEmails = emails;
  }
);

Then(
  "the created orders belong to these loyalty members:",
  { table: tableOf({ loyaltyEmail: "string" }) },
  (world) => {
    const created = ensure(recall(world.state, "createdLoyaltyEmails"), { label: "created loyalty emails" })
      .toBeDefined().value;
    ensure(created, { label: "created loyalty emails" }).toEqual(world.table.hashes().map((row) => row.loyaltyEmail));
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
