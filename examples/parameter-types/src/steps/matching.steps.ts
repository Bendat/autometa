import { Then } from "../suite";
import {
  compileError,
  isParameterTypeRegistered,
  matchingStepExpressions,
} from "../support/step-matching";

// Positive control: proves the matcher sees the root's step definitions, so the negative checks below cannot pass
// vacuously.
Then(
  "{string} matches only the step {string}",
  (text, expression, { ensure }) => {
    ensure(matchingStepExpressions(text)).toStrictEqual([expression]);
  }
);

// In a real run this line would be an undefined step ("No step definition matched").
Then("{string} does not match any step", (text, { ensure }) => {
  ensure(matchingStepExpressions(text)).toStrictEqual([]);
});

Then("the parameter type {string} is registered", (name, { ensure }) => {
  ensure(isParameterTypeRegistered(name)).toBe(true);
});

Then("the parameter type {string} is not registered", (name, { ensure }) => {
  ensure(isParameterTypeRegistered(name)).toBe(false);
});

// An expression that names a type the root does not register cannot be compiled, so no line can match it.
Then(
  "compiling {string} fails with {string}",
  (expression, fragment, { ensure }) => {
    ensure(compileError(expression)).toContain(fragment);
  }
);
