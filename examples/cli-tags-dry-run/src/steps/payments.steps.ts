import { Then, When } from "../step-definitions";
import { journal } from "../support/journal";

When("I pay by {word}", (method: string, { app, ensure }) => {
  journal(`step:I pay by ${method}`);
  ensure(["card", "cash"].includes(method)).toStrictEqual(true);
  app.cafe.paid = true;
});

Then("the payment is accepted", ({ app, ensure }) => {
  journal("step:the payment is accepted");
  ensure(app.cafe.paid).toStrictEqual(true);
});
