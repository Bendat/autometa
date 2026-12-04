import { Given, Then, ensure } from "../runner";

// {ordinal}: `1st`, `22nd`, `103rd`... become the number.
Given("I am {ordinal} in the queue", (position, world) => {
  world.queuePosition = position;
});

Then("my queue position is the number {int}", (expected, world) => {
  ensure(typeof world.queuePosition).toBe("number");
  ensure(world.queuePosition).toBe(expected);
});
