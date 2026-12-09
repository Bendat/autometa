import { journal } from "../../../../journal";
import { After, Before, Given, Then } from "#groups/api/orders/refunds";

// The submodule's own definition of a step the orders module also defines. The nearer one wins: this one runs.
Given("the refund policy is {word}", (policy: string) => {
  journal.record(`policy:refunds:${policy}`);
});

Then("the refund policy is the refunds module's", ({ ensure }) => {
  ensure(journal.entries().filter((entry) => entry.startsWith("policy:"))).toEqual(["policy:refunds:strict"]);
});

// The last of the four Before hooks: root, group, orders module, then this submodule.
Before(() => {
  journal.record("refunds:before");
});

// Ends first of the three: the submodule's After runs before its module's, and the group's last.
After(() => {
  journal.record("refunds:after");
});

Then("the hooks ran from the root to the refunds module", ({ ensure }) => {
  ensure(journal.entries().filter((entry) => entry.endsWith(":before"))).toEqual([
    "root:before",
    "api:before",
    "orders:before",
    "refunds:before",
  ]);
});
