// THROWAWAY spike. Business-language steps; the UI details live here, never in the feature files.
import { Given, Then, When } from "../suite";

const PLACES: Record<string, string> = {
  "the shop's home page": "/",
  "the plants list": "/plants",
  "the sign-in page": "/account",
  "the basket": "/basket",
};

Given("a shopper on {string}", async (place: string, { app }) => {
  await app.screen.goto(PLACES[place] ?? place);
});
Given("a shopper on the {string} page", async (plant: string, { app }) => {
  await app.screen.goto("/plants");
  await app.screen.getByRole("link", { name: plant }).click();
});

When("they open the plants list", async ({ app }) => {
  await app.screen.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Plants" }).click();
});
When("they open the {string} page", async (plant: string, { app }) => {
  await app.screen.getByRole("link", { name: plant }).click();
});
When("they search for {string}", async (term: string, { app }) => {
  await app.screen.getByRole("searchbox", { name: "Search plants" }).fill(term);
  await app.screen.getByRole("button", { name: "Search" }).click();
});
When("they filter for pet-safe plants", async ({ app }) => {
  await app.screen.getByRole("button", { name: "Filters" }).click();
  await app.screen.getByRole("checkbox", { name: "Pet safe" }).check();
});
When("they follow the spring offers", async ({ app }) => {
  await app.screen.getByRole("link", { name: "Spring offers" }).click();
});
Given("they add the first plant to the basket", async ({ app }) => {
  await app.screen.getByRole("button", { name: "Add to basket" }).first().click();
});
When("they choose the {string} pot", async (size: string, { app }) => {
  await app.screen.getByRole("combobox", { name: "Pot size" }).selectOption(size);
});
When("they add it to the basket", async ({ app }) => {
  await app.screen.getByRole("button", { name: "Add to basket" }).click();
});
When("they check out from the basket", async ({ app }) => {
  await app.screen.getByRole("link", { name: "Basket" }).click();
  await app.screen.getByRole("button", { name: "Check out" }).click();
});
When("they sign in as {string}", async (email: string, { app }) => {
  await app.screen.getByRole("textbox", { name: "Email" }).fill(email);
  await app.screen.getByLabel("Password").fill("not-a-real-password");
  await app.screen.getByRole("button", { name: "Sign in" }).click();
});

Then("they see the price {string}", async (price: string, { app, ensure }) => {
  ensure(await app.screen.getByText(price).count()).toBeGreaterThan(0);
});
Then("they are on the plants list", async ({ app, ensure }) => {
  ensure(new URL(app.screen.url()).pathname).toBe("/plants");
});
Then("the filters are open", async ({ app, ensure }) => {
  ensure(await app.screen.getByRole("button", { name: "Filters" }).getAttribute("aria-expanded")).toBe("true");
});
Then("the order is confirmed", async ({ app, ensure }) => {
  ensure(await app.screen.getByRole("heading", { name: "Order confirmed" }).count()).toBe(1);
});
Then("the basket holds {int} item(s)", async (count: number, { app, ensure }) => {
  ensure(await app.screen.locator("#count").textContent()).toBe(String(count));
});
Then("they are told they are signed in", async ({ app, ensure }) => {
  ensure(await app.screen.getByRole("status").textContent()).toContain("Signed in as");
});
Then("they see the offers", async ({ app, ensure }) => {
  ensure(await app.screen.getByRole("heading", { name: "Spring offers" }).count()).toBe(1);
});
