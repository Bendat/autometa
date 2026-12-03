import { Then, When, ensure } from "../step-definitions";
import { journal } from "../support/journal";

When("I pay by {word}", (method: string, world) => {
  journal(`step:I pay by ${method}`);
  ensure(["card", "cash"].includes(method)).toStrictEqual(true);
  world.paid = true;
});

Then("the payment is accepted", (world) => {
  journal("step:the payment is accepted");
  ensure(world.paid).toStrictEqual(true);
});
