import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { defineSuite, HTTP, lastHttpResponse, ledgerPlugin, scenarioExchanges } from "@autometa/autometa";

/** What a scenario's steps share: one record, built afresh for every attempt. */
interface MenuWorld {
  server: Server | undefined;
  baseUrl: string;
}

const newMenuWorld = (): MenuWorld => ({ server: undefined, baseUrl: "" });

/** How many attempts have reached the last step. It lives outside the world on purpose: a new attempt keeps it. */
let attemptsAtTheLastStep = 0;

export const root = defineSuite({
  fixtures() {
    return { menu: newMenuWorld };
  },
});
const { Given, When, Then } = root;

Given("the menu service is running", async ({ app, cleanup }) => {
  const world = app.menu;
  const server = createServer((request, response) => {
    response
      .writeHead(200, { "content-type": "application/json" })
      .end(JSON.stringify({ item: request.url, price: 2.8 }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  world.server = server;
  world.baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  cleanup.add("close the menu service", async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
});

When("I ask the menu service for the espresso price", async ({ app }) => {
  const http = HTTP.create({ plugins: [ledgerPlugin()] }).url(app.menu.baseUrl);
  await http.route("v1", "menu", "espresso").get();
});

// In the second attempt the first attempt's call is not in the ledger: this reads 1, where it read 2 before the
// ledger started each attempt empty.
Then("the scenario's ledger holds {int} exchange(s)", (count: number, { ensure }) => {
  ensure(scenarioExchanges()).toHaveLength(count);
});

Then("the espresso lookup of this attempt can be found again", ({ ensure }) => {
  ensure(lastHttpResponse({ method: "GET", path: "/v1/menu/espresso" }).status).toBe(200);
});

// Fails the first attempt, after its call, so that a second attempt runs.
Then("the kitchen is ready on the second attempt", () => {
  attemptsAtTheLastStep += 1;
  if (attemptsAtTheLastStep < 2) {
    throw new Error("the kitchen was not ready on the first attempt");
  }
});
