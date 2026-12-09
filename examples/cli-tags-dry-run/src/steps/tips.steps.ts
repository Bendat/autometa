import { When } from "../step-definitions";
import { journal } from "../support/journal";

When("I leave a {int} EUR tip", (amount: number, { app }) => {
  journal(`step:I leave a ${amount} EUR tip`);
  app.cafe.tip += amount;
});
