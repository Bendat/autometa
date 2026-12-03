import { Then, ensure } from "../runner";
import { matchingStepExpressions } from "../support/step-matching";

// Positive control: proves the matcher sees this runner's definitions, so the
// negative checks below cannot pass vacuously.
Then("{string} matches only the step {string}", (text, expression) => {
  ensure(matchingStepExpressions(text)).toStrictEqual([expression]);
});

// In a real run this line would be an undefined step ("No step definition matched").
Then("{string} does not match any step", (text) => {
  ensure(matchingStepExpressions(text)).toStrictEqual([]);
});
