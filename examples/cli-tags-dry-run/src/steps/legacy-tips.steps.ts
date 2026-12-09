import { When } from "../step-definitions";
import { journal } from "../support/journal";

// Left over from an older suite: "{float}" also matches whole numbers, so
// "I leave a 2 EUR tip" matches both this and tips.steps.ts. Normal runs use the first
// match; a dry run reports the step as ambiguous and lists both definitions.
When("I leave a {float} EUR tip", (amount: number, { app }) => {
  journal(`step:I leave a ${amount} EUR tip (legacy)`);
  app.cafe.tip += amount;
});
