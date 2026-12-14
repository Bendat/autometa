import { Given, Then, When, tableOf } from "../suite";
import { ensure } from "@autometa/autometa";
import type { MenuItem } from "../../../.api/src/types/domain.js";
import type { World } from "../suite";
import { recall } from "../world";
import { performRequest } from "../utils/http";
import { normalizeRegion, type MenuExpectation as MenuExpectationValue } from "../utils/regions";
import { requireResponse } from "../utils/assertions";

/** The default menu, one row per drink: the price is a number, converted before the step runs. */
const menuExpectations = tableOf({ name: "string", price: "float", size: "string" });

/** A drink's fields, as `field | value` rows; a value is read by the field it belongs to. */
const menuFields = tableOf({ field: "string", value: "string" });
type MenuFieldRow = { readonly field: string; readonly value: string };

const priceChanges = tableOf({ name: "string", price: "float" });

When("I request the menu listing", async (world) => {

  await performRequest(world, "get", "/menu");
  const items = extractMenuItems(world);
  world.app.memory.rememberMenuSnapshot(items);
});

Then("the menu should include the default drinks", { table: menuExpectations }, (world) => {
  const expectations = world.table.hashes();
  const items = ensureMenuItems(world);
  for (const expectation of expectations) {
    const item = findMenuItem(world, items, expectation.name);
    ensureCloseTo(
      item.price,
      expectation.price,
      2,
      `Price mismatch for ${expectation.name}.`
    );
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

Given("I create a seasonal drink named {string}", { table: menuFields }, async (name, world) => {
  const fields = world.table.hashes();
  const payload = buildMenuPayload(name, fields);
  await performRequest(world, "post", "/menu", { body: payload });
  world.ensure(requireResponse(world.app.client)).toHaveStatus(201);
  const created = parseMenuItem(world);
  world.app.memory.rememberLastMenuItem(created);
  world.state.createdItems.push(created.name);
});

Then(
  "the menu should include an item named {string} with price {float} and size {string}",
  (name, price, size, world) => {
    const items = ensureMenuItems(world);
    const item = findMenuItem(world, items, name);
    ensureCloseTo(item.price, price, 2, `Price mismatch for ${name}.`);
    ensure(item.size, {
      label: `Size mismatch for ${name}.`,
    }).toStrictEqual(size);
    world.app.memory.rememberLastMenuItem(item);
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
    await performRequest(world, "post", "/menu", { body: payload });
    world.ensure(requireResponse(world.app.client)).toHaveStatus(201);
  }
);

When("I retire the drink named {string}", async (name, world) => {
  await performRequest(world, "delete", `/menu/${encodeURIComponent(name)}`);
  world.ensure(requireResponse(world.app.client)).toHaveStatus(204);
});

Then("the menu should not include {string}", async (name, world) => {
  await performRequest(world, "get", "/menu", { updateHistory: false });
  const items = extractMenuItems(world);
  ensure(
    items.some((item) => item.name.toLowerCase() === name.toLowerCase()),
    { label: `Menu should not include ${name}.` }
  ).toBeFalsy();
});

Given("the following menu price changes are pending", { table: priceChanges }, (world) => {
  world.state.priceUpdates = world.table.hashes();
});

When("I apply the bulk price update", async (world) => {
  const updates = recall(world.state, "priceUpdates") ?? [];
  await performRequest(world, "patch", "/menu/prices", { body: { updates } });
  world.ensure(requireResponse(world.app.client)).toHaveStatus(200);
  const updated = extractMenuItems(world);
  world.app.memory.rememberMenuSnapshot(updated);
});

Then("each price change should be reflected in the latest menu", (world) => {
  const updates = recall(world.state, "priceUpdates") ?? [];
  const items = ensureMenuItems(world);
  for (const update of updates) {
    const item = findMenuItem(world, items, update.name);
    ensureCloseTo(item.price, update.price, 2, `Price mismatch for ${update.name}.`);
  }
});

Given(
  'the seasonal schedule for {menuRegion} is configured',
  (region, world) => {
    const normalized = normalizeRegion(region);
    if (!normalized) throw new Error(`Invalid region: ${region}`);
    world.state.region = normalized;
  }
);

When('I request the menu listing for {menuRegion}', async (region, world) => {
  const normalized = normalizeRegion(region);
  if (!normalized) throw new Error(`Invalid region: ${region}`);
  world.state.region = normalized;
  await performRequest(world, "get", "/menu", { query: { region: normalized.toLowerCase() } });
  const items = extractMenuItems(world);
  world.app.memory.rememberMenuSnapshot(items);
});

Then(
  'the regional menu should include {menuSelection}',
  (expectation, world) => {
    assertRegionFits(world, expectation);
    const snapshot = ensureMenuItems(world);
    const item = findMenuItem(world, snapshot, expectation.beverage);
    world.app.memory.rememberLastMenuItem(item);
  }
);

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

Then(
  "the menu snapshot should be available on the world context",
  (world) => {
    const snapshot = recall(world.state, "menuSnapshot") ?? [];
    ensure(Array.isArray(snapshot), {
      label: "Menu snapshot should be stored as an array.",
    }).toBeTruthy();
  }
);

Then(
  "the last tracked menu item should be {string}",
  (name, world) => {
    ensure(recall(world.state, "lastMenuItem")?.name, {
      label: "Scenario item mismatch on world context.",
    }).toStrictEqual(name);
  }
);

/**
 * What the builder's `{menuSelection}` transformer checked from inside: the beverage must belong to the region the
 * scenario chose, and the first beverage named chooses the region when none was.
 */
function assertRegionFits(world: World, expectation: MenuExpectationValue): void {
  const activeRegion = recall(world.state, "region");
  if (activeRegion && activeRegion !== expectation.region) {
    throw new Error(`Beverage ${expectation.beverage} is not available in the ${activeRegion} region`);
  }
  if (!activeRegion) {
    world.state.region = expectation.region;
  }
}

function extractMenuItems(world: World): MenuItem[] {
  const body = world.app.client.lastResponseBody as { items?: MenuItem[] } | MenuItem[] | undefined;
  if (Array.isArray(body)) {
    return body.map((item) => ({ ...item }));
  }
  const items = Array.isArray(body?.items) ? body?.items ?? [] : [];
  return items.map((item) => ({ ...item }));
}

function ensureMenuItems(world: World): MenuItem[] {
  const snapshot = recall(world.state, "menuSnapshot");
  if (!snapshot) {
    const items = extractMenuItems(world);
    world.app.memory.rememberMenuSnapshot(items);
    return items;
  }
  return snapshot;
}

function findMenuItem(world: World, items: MenuItem[], name: string): MenuItem {
  return ensure(
    items.find((item) => item.name.toLowerCase() === name.toLowerCase()),
    { label: `Menu item ${name} not found` }
  )
    .toBeDefined()
    .value as MenuItem;
}

function buildMenuPayload(
  name: string,
  fields: MenuFieldRow[]
): Partial<MenuItem> {
  const payload: Partial<MenuItem> = { name };
  for (const row of fields) {
    const field = String(row.field).toLowerCase();
    const value = row.value;
    if (field === "price") {
      payload.price = Number(value);
      continue;
    }
    if (field === "size") {
      payload.size = String(value);
      continue;
    }
    if (field === "description") {
      payload.description = String(value);
      continue;
    }
    if (field === "season") {
      const season = String(value);
      payload.season = season;
      payload.seasonal = season.trim().length > 0;
    }
  }
  payload.seasonal = payload.seasonal ?? true;
  payload.size = payload.size ?? "12oz";
  payload.price = payload.price ?? 6;
  return payload;
}

function parseMenuItem(world: World): MenuItem {
  const body = ensure(world.app.client.lastResponseBody as MenuItem | undefined, {
    label: "Menu creation response is missing",
  })
    .toBeDefined()
    .value as MenuItem;
  return {
    name: body?.name ?? "",
    price: body?.price ?? 0,
    size: body?.size ?? "",
    seasonal: body?.seasonal ?? false,
    description: body?.description ?? null,
    season: body?.season ?? null,
  } as MenuItem;
}

function ensureCloseTo(
  actual: number,
  expected: number,
  precision: number,
  label: string
): void {
  ensure(Number.isFinite(actual), {
    label: `${label} (actual)`
  }).toBeTruthy();
  ensure(Number.isFinite(expected), {
    label: `${label} (expected)`
  }).toBeTruthy();
  const tolerance = Math.pow(10, -precision) / 2;
  const difference = Math.abs(actual - expected);
  ensure(difference <= tolerance, { label }).toBeTruthy();
}
