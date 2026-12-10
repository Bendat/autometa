import { Given, Then } from "../suite";

// {ordinal}: `1st`, `22nd`, `103rd`... become the number.
Given("I am {ordinal} in the queue", (position, { state }) => {
  state.queuePosition = position;
});

Then("my queue position is the number {int}", (expected, { state, ensure }) => {
  ensure(typeof state.queuePosition).toBe("number");
  ensure(state.queuePosition).toBe(expected);
});
