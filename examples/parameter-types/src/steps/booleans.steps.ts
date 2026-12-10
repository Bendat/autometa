import { Given, Then } from "../suite";

// {boolean}: `true` / `false` become a real boolean.
Given("the {string} feature flag is {boolean}", (name, enabled, { state }) => {
  state.flags.set(name, enabled);
});

// {bool}: the same type under its short v0 name.
Given("the newsletter opt-in is {bool}", (optedIn, { state }) => {
  state.flags.set("newsletter", optedIn);
});

// Assertions spell the expected value as a {word} so they do not depend on the type under test.
Then(
  "the {string} flag is stored as the boolean {word}",
  (name, expected, { state, ensure }) => {
    const stored = state.flags.get(name);
    ensure(typeof stored).toBe("boolean");
    ensure(stored).toBe(expected === "true");
  }
);
