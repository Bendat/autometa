/**
 * Playbook: a step that carries both a data table and a doc string.
 *
 * Scenarios: features/tables/table-and-docstring.feature
 *
 * Gherkin 42 accepts the table and the doc string on one step, in either order.
 * Both are read from the runtime: `requireDataTable(world)` for the
 * table, `world.docString` (or `consumeDocstring()`) for the text
 * and `getDocstringMediaType()` for the tag after the opening `"""`.
 */
import { Then, When } from "../suite";
import { ensure } from "@autometa/core";
import type { World } from "../suite";
import { recall, type ScenarioState } from "../world";
import { docStringMediaType, requireDataTable } from "../support/tables";

type NotedOrders = ScenarioState["notedOrders"];

function stash(world: World, value: NotedOrders): void {
  world.state.notedOrders = value;
}

function stashed(world: World): NotedOrders {
  const value = recall(world.state, "notedOrders");
  if (!value) {
    throw new Error("No orders were placed with a note in this scenario");
  }
  return value;
}

When("I place these orders with a note", (world: World) => {
  stash(world, {
    orders: requireDataTable(world).hashes(),
    note: world.docString ?? "",
    mediaType: docStringMediaType(),
  });
});

When("I place these orders with a JSON note", (world: World) => {
  stash(world, {
    orders: requireDataTable(world).hashes(),
    note: world.docString ?? "",
    mediaType: docStringMediaType(),
  });
  ensure(stashed(world).mediaType).toBe("json");
});

Then(
  "the note is {string} for {int} orders",
  (note: string, count: number, world: World) => {
    const placed = stashed(world);
    ensure(placed.note).toBe(note);
    ensure(placed.orders).toHaveLength(count);
  }
);

Then(
  "the note has pickup {string} and applies to {int} order",
  (pickup: string, count: number, world: World) => {
    const placed = stashed(world);
    const note = JSON.parse(placed.note) as { note: string; pickup: string };
    ensure(note.pickup).toBe(pickup);
    ensure(placed.orders).toHaveLength(count);
  }
);

Then("this step has no table and no doc string", (world: World) => {
  ensure(world.table).toBeUndefined();
  ensure(world.docString).toBeUndefined();
});
