import { ensure } from "@autometa/autometa";

import { Given, Then, When, tableOf, type World } from "../../suite";
import type { MenuItem } from "../../../../.api/src/types/domain.js";
import type { MenuFieldInput, MenuPriceUpdate } from "../../brew-buddy/capabilities/menu/menu.service";
import { recall } from "../../world";
import type { MenuExpectation } from "../../utils/regions";
import { requireResponse } from "../../brew-buddy/domain/ensure/facets";

/** The default menu, one row per drink: the price is a number, converted before the step runs. */
const menuExpectations = tableOf({ name: "string", price: "float", size: "string" });

/** A drink's fields, as `field | value` rows; the menu service reads each value by the field it belongs to. */
const menuFields = tableOf({ field: "string", value: "string" });

const priceChanges = tableOf({ name: "string", price: "float" });

When("I request the menu listing", async (world) => {
  await world.app.client.menu.requestListing();
});

Then("the menu should include the default drinks", { table: menuExpectations }, (world) => {
  const items = ensureMenuItems(world);
  for (const expectation of world.table.hashes()) {
    const item = findMenuItem(world, items, expectation.name);
    ensure(item.price, {
      label: `Price mismatch for ${expectation.name}.`,
    }).toBeCloseTo(expectation.price, 2);
    ensure(item.size, {
      label: `Size mismatch for ${expectation.name}.`,
    }).toStrictEqual(expectation.size);
  }
});

Then("the menu should contain at least one item", (world) => {
  const items = ensureMenuItems(world);
  ensure(items.length > 0, {
    label: "Menu should contain at least one item.",
  }).toBeTruthy();
});

Given(
  "I create a seasonal drink named {string}",
  { table: menuFields },
  async (name, world) => {
    const inputs: MenuFieldInput[] = world.table.hashes().map((row) => ({
      field: row.field,
      value: row.value,
    }));

    await world.app.client.menu.createSeasonalDrink(name, inputs);
    world.ensure(requireResponse(world)).toHaveStatus(201);
  }
);

Then(
  "the menu should include an item named {string} with price {float} and size {string}",
  (name, price, size, world) => {
    const items = ensureMenuItems(world);
    const item = findMenuItem(world, items, name);
    ensure(item.price, {
      label: `Price mismatch for ${name}.`,
    }).toBeCloseTo(price, 2);
    ensure(item.size, {
      label: `Size mismatch for ${name}.`,
    }).toStrictEqual(size);
    world.app.client.memory.rememberLastMenuItem(item);
  }
);

Then("the seasonal flag should be set to true", (world) => {
  const item = ensure(recall(world.state, "lastMenuItem"), {
    label: "No menu item stored for assertion",
  })
    .toBeDefined()
    .value as MenuItem;
  ensure(item.seasonal, {
    label: "Seasonal flag should be true.",
  }).toStrictEqual(true);
});

Given(
  "a menu item named {string} exists for season {string}",
  async (name, season, world) => {
    const payload = {
      name,
      price: 6,
      size: "12oz",
      season,
      description: `${name} seasonal special`,
    } satisfies Partial<MenuItem> & {
      name: string;
      price: number;
      size: string;
      season: string;
    };
    await world.app.client.history.track(world.app.client.menuClient.create(payload));
    world.ensure(requireResponse(world)).toHaveStatus(201);
  }
);

When("I retire the drink named {string}", async (name, world) => {
  await world.app.client.menu.retireDrink(name);
  world.ensure(requireResponse(world)).toHaveStatus(204);
});

Then("the menu should not include {string}", async (name, world) => {
  const items = await world.app.client.menu.requestListing();
  ensure(
    items.some((item) => item.name.toLowerCase() === name.toLowerCase()),
    { label: `Menu should not include ${name}.` }
  ).toBeFalsy();
});

Given(
  "the following menu price changes are pending",
  { table: priceChanges },
  (world) => {
    world.state.priceUpdates = world.table.hashes();
  }
);

When("I apply the bulk price update", async (world) => {
  const updates = recall(world.state, "priceUpdates") ?? [];
  await world.app.client.menu.applyBulkPriceUpdate(updates as MenuPriceUpdate[]);
  world.ensure(requireResponse(world)).toHaveStatus(200);
});

Then("each price change should be reflected in the latest menu", (world) => {
  const updates = recall(world.state, "priceUpdates") ?? [];
  const items = ensureMenuItems(world);
  for (const update of updates) {
    const item = findMenuItem(world, items, update.name);
    ensure(item.price, {
      label: `Price mismatch for ${update.name}.`,
    }).toBeCloseTo(update.price, 2);
  }
});

Given('the seasonal schedule for {menuRegion} is configured', (region, world) => {
  // Store selection on the scenario so the regional steps can validate against it.
  world.state.region = region;
});

When('I request the menu listing for {menuRegion}', async (region, world) => {
  await world.app.client.menu.requestListingForRegion(region);
});

Then('the regional menu should include {menuSelection}', (expectation, world) => {
  assertRegionFits(world, expectation);
  const snapshot = ensureMenuItems(world);
  const item = findMenuItem(world, snapshot, expectation.beverage);
  world.app.client.memory.rememberLastMenuItem(item);
});

Then('the seasonal flag should reflect {menuSeasonal}', (expected, world) => {
  const resolved = ensure(recall(world.state, "lastMenuItem"), {
    label: "No menu item stored for seasonal assertion",
  })
    .toBeDefined()
    .value as MenuItem;
  ensure(resolved.seasonal, {
    label: "Seasonal flag mismatch.",
  }).toStrictEqual(expected);
});

Then("the menu snapshot should be available on the world context", (world) => {
  const snapshot = recall(world.state, "menuSnapshot") ?? [];
  ensure(Array.isArray(snapshot), {
    label: "Menu snapshot should be stored as an array.",
  }).toBeTruthy();
});

Then("the last tracked menu item should be {string}", (name, world) => {
  ensure(recall(world.state, "lastMenuItem")?.name, {
    label: "Scenario item mismatch on world context.",
  }).toStrictEqual(name);
});

/**
 * What the builder's `{menuSelection}` transformer checked from inside: the beverage must belong to the region the
 * scenario chose, and the first beverage named chooses the region when none was.
 */
function assertRegionFits(world: World, expectation: MenuExpectation): void {
  const activeRegion = recall(world.state, "region");
  if (activeRegion && activeRegion !== expectation.region) {
    throw new Error(`Beverage ${expectation.beverage} is not available in the ${activeRegion} region`);
  }
  if (!activeRegion) {
    world.state.region = expectation.region;
  }
}

function ensureMenuItems(world: World): MenuItem[] {
  return world.app.client.menu.snapshot();
}

function findMenuItem(world: World, items: MenuItem[], name: string): MenuItem {
  return ensure(
    items.find((item) => item.name.toLowerCase() === name.toLowerCase()),
    { label: `Menu item ${name} not found` }
  )
    .toBeDefined()
    .value as MenuItem;
}
