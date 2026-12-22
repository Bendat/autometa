import type { MenuReply } from "../../suite";
import { Then, When } from "./node";

// Playwright's own `request` fixture, on the world under its name. This scenario opens no browser.
When("the price of a {drink} is asked with Playwright's request", async (name: string, { request, app, env, state }) => {
  const response = await request.get(`${env.CAFE_URL ?? app.stub.url}/menu/${name}`, { headers: { "api-key": env.CAFE_API_KEY } });
  state.price = ((await response.json()) as MenuReply).price;
});

Then("the price asked for is {int}", (price: number, { state, ensure }) => {
  ensure(state.price).toBe(price);
});
