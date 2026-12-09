/**
 * Playbook: a step that carries both a data table and a doc string.
 *
 * Scenarios: features/tables/table-and-docstring.feature
 *
 * Gherkin 42 accepts the table and the doc string on one step, in either order.
 * The step declares both in its options, `{ table: tableOf(), docString: docStringOf() }`, and reads `world.table`
 * and `world.docString`: the doc string's `content` is its text and `contentType` is the tag after the opening `"""`.
 */
import { Then, When, docStringOf, tableOf } from "../suite";
import { ensure } from "@autometa/core";
import type { World } from "../suite";
import { recall, type ScenarioState } from "../world";

type NotedOrders = ScenarioState["notedOrders"];

function stash(world: Pick<World, "state">, value: NotedOrders): void {
  world.state.notedOrders = value;
}

function stashed(world: Pick<World, "state">): NotedOrders {
  const value = recall(world.state, "notedOrders");
  if (!value) {
    throw new Error("No orders were placed with a note in this scenario");
  }
  return value;
}

const NOTED = { table: tableOf(), docString: docStringOf() };

When("I place these orders with a note", NOTED, (world) => {
  stash(world, {
    orders: world.table.hashes(),
    note: world.docString.content,
    mediaType: world.docString.contentType,
  });
});

When("I place these orders with a JSON note", NOTED, (world) => {
  stash(world, {
    orders: world.table.hashes(),
    note: world.docString.content,
    mediaType: world.docString.contentType,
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

Then("this step has no table and no doc string", (world) => {
  // The step declares neither, so `world.table` and `world.docString` are not a table or a doc string: their types are
  // messages that say what to declare, and at run time they are `undefined`. A feature that gave this step a table or
  // a doc string would fail it before it ran (AM2302, AM2309).
  ensure(world.table as unknown).toBeUndefined();
  ensure(world.docString as unknown).toBeUndefined();
});
