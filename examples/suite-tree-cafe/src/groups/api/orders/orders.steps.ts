import { till } from "../../../till";
import { Before, After, When, Then, Given } from "#groups/api/orders";
import { journal } from "../../../journal";
import { receiptLine } from "./receipt";

// The orders module's own definition of the step the refunds submodule redefines. A feature on refunds runs its own.
Given("the refund policy is {word}", (policy: string) => {
  journal.record(`policy:orders:${policy}`);
});

// The second of the four Before hooks: the root, then the group, then this module, then the submodule.
Before(() => {
  journal.record("orders:before");
});

After(() => {
  journal.record("orders:after");
});

Given("the customer is {word}", (name: string, { state }) => {
  state.customer = name;
});

When("the customer orders {int} {drink}", (quantity: number, drink: string, { state }) => {
  state.placed = till.place(drink, quantity);
});

When("the customer adds a tip of {int}", (tip: number, { state }) => {
  state.tip = tip;
});

// A step that expects to fail: it keeps what it caught in a slot, and a later step looks at it.
When("the customer asks for the order before ordering", ({ state }) => {
  try {
    void state.placed;
  } catch (error) {
    state.failure = error as never;
  }
});

Then("the order was accepted", ({ state, ensure }) => {
  ensure(state.placed.status).toBe(201);
});

Then("the order was refused because {string}", (reason: string, { state, ensure }) => {
  ensure(state.placed.status).toBe(422);
  ensure(state.placed.body.error).toBe(reason);
});

Then("the order total is {int}", (total: number, { state, ensure }) => {
  ensure(state.placed.body.total).toBe(total);
});

Then("the bill is {int}", (bill: number, { state, ensure }) => {
  const tip = state.has("tip") ? state.tip : 0; // an optional value: ask before reading
  ensure((state.placed.body.total ?? 0) + tip).toBe(bill);
});

Then("the customer is still {string}", (name: string, { state, ensure }) => {
  ensure(state.customer).toBe(name);
});

Then("nothing has been ordered yet", ({ state, ensure }) => {
  ensure(state.has("placed")).toBe(false);
  ensure(state.has("tip")).toBe(false);
});

Then("the receipt reads {string}", (line: string, { ensure }) => {
  ensure(receiptLine()).toBe(line);
});

Then("the failure names the {string} slot", (phrase: string, { state, ensure }) => {
  ensure(state.failure.code).toBe("AM2507");
  ensure(state.failure.message.includes(`"placed" ("${phrase}")`)).toBe(true);
});

// The module did not override `http`, so it is the root's client: the root's base URL, from the env or the stub.
Then("the orders module calls the cafe at the root's base URL", async ({ http, app, env, ensure }) => {
  const response = await http.route("health").get();
  ensure(response.request.fullUrl).toBe(`${env.CAFE_URL ?? app.stub.url}/health`);
});
