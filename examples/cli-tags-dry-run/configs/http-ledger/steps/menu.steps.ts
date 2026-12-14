import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { defineSuite } from "@autometa/autometa";
import { HTTP, ledgerPlugin, scenarioExchanges, type HTTPResponse } from "@autometa/http";

/** What a scenario's steps share: the one record the `menu` fixture builds afresh for every scenario. */
interface MenuWorld {
  server: Server | undefined;
  baseUrl: string;
  /** How many requests the service turns away with a 503 before it answers. */
  busyAnswers: number;
  response: HTTPResponse<unknown> | undefined;
}

const newMenuWorld = (): MenuWorld => ({ server: undefined, baseUrl: "", busyAnswers: 0, response: undefined });

export const root = defineSuite({
  fixtures() {
    return { menu: newMenuWorld };
  },
});
const { Given, When, Then } = root;

Given("the menu service is running", async ({ app, cleanup }) => {
  const world = app.menu;
  // The service reads a counter on the world, so a later step can make it busy.
  const server = createServer((request, response) => {
    if (world.busyAnswers > 0) {
      world.busyAnswers -= 1;
      response.writeHead(503, { "content-type": "application/json" }).end(JSON.stringify({ error: "busy" }));
      return;
    }
    response
      .writeHead(200, { "content-type": "application/json" })
      .end(JSON.stringify({ item: request.url, price: 2.8 }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  world.server = server;
  world.baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  // Closes the service, so a scenario never leaves a listener behind.
  cleanup.add("close the menu service", async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
});

Given("the menu service is busy for its first answer", ({ app }) => {
  app.menu.busyAnswers = 1;
});

// The ledger plugin records every call this client makes. Inside a run it attaches the record to
// the running step; the values of the header and the query parameter below are never recorded.
When("I ask the menu service for the espresso price", async ({ app }) => {
  const world = app.menu;
  const http = HTTP.create({ plugins: [ledgerPlugin()] }).url(world.baseUrl);
  world.response = await http
    .route("v1", "menu", "espresso")
    .param("size", "small")
    .header("Authorization", "Bearer barista-secret-7421")
    .get();
});

When("I ask the menu service for the espresso price, retrying once", async ({ app }) => {
  const world = app.menu;
  const http = HTTP.create({ plugins: [ledgerPlugin()] })
    .url(world.baseUrl)
    .throwOnServerError(true)
    .retry({ attempts: 1, delay: 0 });
  world.response = await http.route("v1", "menu", "espresso").get();
});

Then("the menu service answered with status {int}", (status: number, { app, ensure }) => {
  ensure(app.menu.response?.status).toBe(status);
});

Then("the scenario's ledger holds {int} exchange(s)", (count: number, { ensure }) => {
  ensure(scenarioExchanges()).toHaveLength(count);
});
