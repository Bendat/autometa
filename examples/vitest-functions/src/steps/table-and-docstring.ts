/**
 * Playbook: a step that carries both a data table and a doc string.
 *
 * Scenarios: features/tables/table-and-docstring.feature
 *
 * Gherkin 42 accepts the table and the doc string on one step, in either order.
 * Both are read from the runtime: `world.runtime.requireDataTable()` for the
 * table, `world.runtime.getDocstring()` (or `consumeDocstring()`) for the text
 * and `getDocstringMediaType()` for the tag after the opening `"""`.
 */
import { Then, When, ensure } from "../step-definitions";
import type { BrewBuddyWorld } from "../world";

interface NotedOrders {
  note: string;
  mediaType: string | undefined;
  orders: Record<string, string>[];
}

const notedOrders = new WeakMap<object, NotedOrders>();

function stash(world: BrewBuddyWorld, value: NotedOrders): void {
  notedOrders.set(world.scenario, value);
}

function stashed(world: BrewBuddyWorld): NotedOrders {
  const value = notedOrders.get(world.scenario);
  if (!value) {
    throw new Error("No orders were placed with a note in this scenario");
  }
  return value;
}

When("I place these orders with a note", (world: BrewBuddyWorld) => {
  stash(world, {
    orders: world.runtime.requireDataTable().hashes(),
    note: world.runtime.getDocstring() ?? "",
    mediaType: world.runtime.getDocstringMediaType(),
  });
});

When("I place these orders with a JSON note", (world: BrewBuddyWorld) => {
  stash(world, {
    orders: world.runtime.requireDataTable().hashes(),
    note: world.runtime.getDocstring() ?? "",
    mediaType: world.runtime.getDocstringMediaType(),
  });
  ensure(stashed(world).mediaType).toBe("json");
});

Then(
  "the note is {string} for {int} orders",
  (note: string, count: number, world: BrewBuddyWorld) => {
    const placed = stashed(world);
    ensure(placed.note).toBe(note);
    ensure(placed.orders).toHaveLength(count);
  }
);

Then(
  "the note has pickup {string} and applies to {int} order",
  (pickup: string, count: number, world: BrewBuddyWorld) => {
    const placed = stashed(world);
    const note = JSON.parse(placed.note) as { note: string; pickup: string };
    ensure(note.pickup).toBe(pickup);
    ensure(placed.orders).toHaveLength(count);
  }
);

Then("this step has no table and no doc string", (world: BrewBuddyWorld) => {
  ensure(world.runtime.getDataTable()).toBeUndefined();
  ensure(world.runtime.getDocstring()).toBeUndefined();
});
