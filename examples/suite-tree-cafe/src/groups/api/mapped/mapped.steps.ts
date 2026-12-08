import { cafeOrderSteps } from "../../../packs/cafe-http-steps";
import { Then } from "#groups/api/mapped";

// Demonstrates pack-state interoperability: hand-written steps can read the mapped pack's response handle.
Then("the hand-written step sees the queued {word} order", (expectedDrink: string, { ensure }) => {
  const placed = cafeOrderSteps.state.order.get().data as { drink?: string; status?: string };
  ensure(placed.drink).toBe(expectedDrink);
  ensure(placed.status).toBe("queued");
});
