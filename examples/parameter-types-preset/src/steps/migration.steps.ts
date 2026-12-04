import { Given, When, Then, ensure } from "../runner";
import { describeValue } from "../support/describe-value";

/*
 * v0 `{primitive}` replaced by the narrowest type for each value. Each step below
 * says what it expects, so the handler gets a typed value and nothing is guessed.
 */

Given("an order for {int} flat whites", (quantity, world) => {
  world.order.quantity = quantity;
});

Given("each one costs {float}", (unitPrice, world) => {
  world.order.unitPrice = unitPrice;
});

Given("the order is for {string}", (customer, world) => {
  world.order.customer = customer;
});

Given("the order status is {word}", (status, world) => {
  world.order.status = status;
});

Given("gift wrapping is {boolean}", (giftWrap, world) => {
  world.order.giftWrap = giftWrap;
});

Given("the order is due {date}", (due, world) => {
  world.order.due = due;
});

// {word} keeps digits as text: leading zeros and long digit runs survive intact.
Given("the tracking code is {word}", (trackingCode, world) => {
  world.order.trackingCode = trackingCode;
});

Then("the order is recorded as:", (world) => {
  const rows = world.runtime
    .requireTable("horizontal", { coerce: false })
    .records<{ field: string; type: string; value: string }>();
  for (const { field, type, value } of rows) {
    const actual = describeValue(
      world.order[field as keyof typeof world.order]
    );
    ensure(actual, { label: field }).toStrictEqual({ type, shown: value });
  }
});

// {jsonLiteral}: our own narrow type for steps that really accept mixed values.
When("the setting {string} is set to {jsonLiteral}", (key, value, world) => {
  world.settings.set(key, value);
});

Then(
  "the setting {string} holds a {word} shown as {string}",
  (key, type, shown, world) => {
    ensure(world.settings.has(key)).toBe(true);
    ensure(describeValue(world.settings.get(key))).toStrictEqual({
      type,
      shown,
    });
  }
);
