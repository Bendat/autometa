import { Then, When, tableOf, type World } from "../../suite";
import { requireResponse } from "../../brew-buddy/domain/ensure/facets";

// Order details are a vertical table: the keys are in its first column, and `transpose: true` makes them the headers.
const ORDER_DETAILS = { table: tableOf(), transpose: true } as const;
// ...and an order may also be placed with the details left out.
const OPTIONAL_ORDER_DETAILS = { table: tableOf().optional(), transpose: true } as const;

When(
  "I place an order for {string}",
  OPTIONAL_ORDER_DETAILS,
  async (drink: string, world) => {
    await world.app.client.ordering.placeOrderForDrink(drink, world.table);
  }
);

// The table is declared required: a feature that gives none fails the step (AM2301) before this runs.
When("I place and pay for an order", ORDER_DETAILS, async (world) => {
  await world.app.client.ordering.placeAndPayFromTable(world.table);
});

Then(
  "the order response should include a preparation ticket",
  (world: World) => {
    world.app.client.ordering.rememberTicketFromLastResponse();
  }
);

Then(
  "the order status should be {string}",
  async (status: string, world: World) => {
    await world.app.client.ordering.assertOrderStatus(status);
  }
);

Then(
  "the order should record the milk as {string}",
  async (expected: string, world: World) => {
    await world.app.client.ordering.refreshRecordedOrder();
    world.ensure.order.milkIs(expected);
  }
);

Then(
  "the order should record the sweetener as {string}",
  async (expected: string, world: World) => {
    await world.app.client.ordering.refreshRecordedOrder();
    world.ensure.order.sweetenerIs(expected);
  }
);

Then(
  "the order should be rejected with status {int}",
  (status: number, world: World) => {
    world.ensure(requireResponse(world)).toHaveStatus(status);
    world.app.client.ordering.assertRejectedStatus(status);
  }
);

Then(
  "the rejection reason should be {string}",
  (reason: string, world: World) => {
    world.app.client.ordering.assertRejectedReason(reason);
  }
);
