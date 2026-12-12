import { Then } from "#groups/api/bills";
import { stampLine } from "./stamp-line";

/** What the bills service answers when it issues a stamp card (201), and when it refuses (4xx). `.returns({ ... })` runs them on each body. */
function issuedCard(body: unknown): { card: string; path: string } {
  const issued = body as { card?: unknown; path?: unknown } | null;
  if (typeof issued?.card !== "string" || typeof issued.path !== "string") {
    throw new Error(`the bills service issued a card with no card and path: ${JSON.stringify(body)}`);
  }
  return { card: issued.card, path: issued.path };
}
function refusal(body: unknown): { error: string } {
  return { error: String((body as { error?: unknown } | null)?.error) };
}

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

// The root's `httpClient()` brings `toHaveStatus`, so a step asserts on the response it holds. On a hard chain it also
// narrows: `.value` is the 201 member of the response union, so `data` is the card and not "a card or a refusal".
Then("the bills service issues a card at {string}", async (path: string, { http, ensure }) => {
  const response = await http.route("stamps").returns({ 201: issuedCard, "4xx": refusal }).post();
  const issued = ensure(response).toHaveStatus(201).value.data;
  ensure(issued.path).toBe(path);
});

// `ensure.http.last(...)` finds the call in the scenario's ledger, so nothing has to carry the response from the step that
// made it. The client brings it with the matchers; `ensure.not.http.last(...)` reads the same way, negated.
Then("the last call to the bills service was accepted as JSON", ({ ensure }) => {
  ensure.http.last({ method: "POST" }).toHaveStatus(201).toHaveHeader("content-type", /json/);
  ensure.not.http.last({ method: "POST" }).toHaveStatus("4xx");
});
