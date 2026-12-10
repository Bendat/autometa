import { Given, Then, When, tableOf, type Order } from "../suite";
import { describeValue } from "../support/describe-value";

/*
 * v0 `{primitive}` replaced by the narrowest type for each value. Each step below says what it expects, so the handler
 * gets a typed value and nothing is guessed.
 */

Given("an order for {int} flat whites", (quantity, { state }) => {
  state.order = { ...state.order, quantity };
});

Given("each one costs {float}", (unitPrice, { state }) => {
  state.order = { ...state.order, unitPrice };
});

Given("the order is for {string}", (customer, { state }) => {
  state.order = { ...state.order, customer };
});

Given("the order status is {word}", (status, { state }) => {
  state.order = { ...state.order, status };
});

Given("gift wrapping is {boolean}", (giftWrap, { state }) => {
  state.order = { ...state.order, giftWrap };
});

Given("the order is due {date}", (due, { state }) => {
  state.order = { ...state.order, due };
});

// {word} keeps digits as text: leading zeros and long digit runs survive intact.
Given("the tracking code is {word}", (trackingCode, { state }) => {
  state.order = { ...state.order, trackingCode };
});

// The table holds the field, the type and the value as text, as the feature file has them. Each row is checked
// against the value the step stored. A missing cell reads as "", so a row with a blank cell fails the check.
Then(
  "the order is recorded as:",
  { table: tableOf() },
  ({ table, state, ensure }) => {
    for (const row of table.hashes()) {
      const field = row.field ?? "";
      const actual = describeValue(state.order[field as keyof Order]);
      ensure(actual, { label: field }).toStrictEqual({
        type: row.type ?? "",
        shown: row.value ?? "",
      });
    }
  }
);

// {jsonLiteral}: our own narrow type for steps that really accept mixed values.
When(
  "the setting {string} is set to {jsonLiteral}",
  (key, value, { state }) => {
    state.settings.set(key, value);
  }
);

Then(
  "the setting {string} holds a {word} shown as {string}",
  (key, type, shown, { state, ensure }) => {
    ensure(state.settings.has(key)).toBe(true);
    ensure(describeValue(state.settings.get(key))).toStrictEqual({
      type,
      shown,
    });
  }
);
