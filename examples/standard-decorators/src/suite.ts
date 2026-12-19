import { defineSuite, provide, slot } from "@autometa/autometa";
import { Cashier, Receipts } from "./cashier";
import { audit, clearAudit, labelOf } from "./decorators";
import { Till } from "./till";

export const root = defineSuite({
  state: { till: slot<Till>() },
  fixtures: ({ layers }) => layers({ receipts: provide(Receipts) }, { cashier: provide(Cashier) }),
});

export const { Given, When, Then, Before } = root;

Before(() => {
  clearAudit();
});

Then("the till class is labelled {string}", (label: string, { ensure }) => {
  ensure(labelOf(Till)).toBe(label);
});

Given("a till", ({ state }) => {
  state.till = new Till();
});

When("{int} is rung up", (amount: number, { state }) => {
  state.till.ringUp(amount);
});

Then("the till holds {int}", (total: number, { state, ensure }) => {
  ensure(state.till.total).toBe(total);
});

Then("the audit log reads {string}", (expected: string, { ensure }) => {
  ensure(audit().join(", ")).toBe(expected);
});

When("the cashier rings up {string}", (item: string, { app }) => {
  app.cashier.ringUp(item);
});

Then("the receipts read {string}", (expected: string, { app, ensure }) => {
  ensure(app.receipts.lines.join(", ")).toBe(expected);
});

Then("the cashier keeps the scenario's receipts", ({ app, ensure }) => {
  ensure(app.cashier.keeps(app.receipts)).toBe(true);
});
