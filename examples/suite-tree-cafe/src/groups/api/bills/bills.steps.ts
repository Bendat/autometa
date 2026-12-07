import { Then } from "#groups/api/bills";
import { stampLine } from "./stamp-line";

Then("the bills service is called at {string}", (url: string, { http, ensure }) => {
  ensure(http.get("/total").body.url).toBe(url);
});

Then("the bills client asks for {string}", (url: string, { app, ensure }) => {
  ensure(app.billsClient.totalUrl()).toBe(url);
});

// A step that is not the pack's reads the pack's slot through the pack's handle (see stamp-line.ts).
Then("the bill shows {string}", (line: string, { ensure }) => {
  ensure(stampLine()).toBe(line);
});

// The pack's slot is not on the world: attaching a pack adds nothing to what a step receives.
Then("the world does not hold the card", ({ state, ensure }) => {
  ensure("card" in state).toBe(false);
});
