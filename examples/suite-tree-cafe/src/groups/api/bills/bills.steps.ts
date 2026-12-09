import { Then } from "#groups/api/bills";
import { stampLine } from "./stamp-line";

Then("the bills service answers with a total of {int} at {string}", async (total: number, path: string, { http, ensure }) => {
  const response = await http.route("total").returns<{ total: number; path: string }>().get();
  ensure(response.data).toEqual({ total, path });
});

Then("the bills client reads a total of {int} at {string}", async (total: number, path: string, { app, ensure }) => {
  ensure(await app.billsClient.total()).toEqual({ total, path });
});

// A step that is not the pack's reads the pack's slot through the pack's handle (see stamp-line.ts).
Then("the bill shows {string}", (line: string, { ensure }) => {
  ensure(stampLine()).toBe(line);
});

// The pack's slot is not on the world: attaching a pack adds nothing to what a step receives.
Then("the world does not hold the card", ({ state, ensure }) => {
  ensure("card" in state).toBe(false);
});
