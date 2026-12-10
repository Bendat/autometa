import { When, Then, ensure } from "../runner";

// {text}: single- or double-quoted text, handed over without the surrounding quotes.
When("the banner reads {text}", (banner, world) => {
  world.banner = banner;
});

// Built-in {string}, for comparison: it also strips the quotes, and it unescapes \" and \'.
When(
  "the banner is set with the built-in string type to {string}",
  (banner, world) => {
    world.banner = banner;
  }
);

// The expected text comes from a doc string, so no quoting rules apply to it.
Then("the banner text is exactly:", (world) => {
  const expected = world.runtime.consumeDocstring() ?? "";
  ensure(world.banner).toBe(expected);
});

Then("the banner text is empty", (world) => {
  ensure(world.banner).toBe("");
});
