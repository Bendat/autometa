import { Then, When, docStringOf } from "../suite";

// {text}: single- or double-quoted text, handed over without the surrounding quotes.
When("the banner reads {text}", (banner, { state }) => {
  state.banner = banner;
});

// Built-in {string}, for comparison: it also strips the quotes, and it unescapes \" and \'.
When(
  "the banner is set with the built-in string type to {string}",
  (banner, { state }) => {
    state.banner = banner;
  }
);

// The expected text comes from a doc string, so no quoting rules apply to it. The step declares the doc string it reads.
Then(
  "the banner text is exactly:",
  { docString: docStringOf() },
  ({ docString, state, ensure }) => {
    ensure(state.banner).toBe(docString.content);
  }
);

Then("the banner text is empty", ({ state, ensure }) => {
  ensure(state.banner).toBe("");
});
