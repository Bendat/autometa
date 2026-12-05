import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { CucumberRunner } from "@autometa/core/runner";
import { HTTP, ledgerPlugin, scenarioExchanges, type HTTPResponse } from "@autometa/http";

interface MenuWorld {
  server: Server | undefined;
  baseUrl: string;
  /** How many requests the service turns away with a 503 before it answers. */
  busyAnswers: number;
  response: HTTPResponse<unknown> | undefined;
}

const worldDefaults: MenuWorld = { server: undefined, baseUrl: "", busyAnswers: 0, response: undefined };

export const stepsEnvironment = CucumberRunner.builder().withWorld<MenuWorld>(worldDefaults).steps();
const { Given, When, Then, And, AfterScenario, ensure } = stepsEnvironment;

Given("the menu service is running", async (world: MenuWorld) => {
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
});

And("the menu service is busy for its first answer", (world: MenuWorld) => {
  world.busyAnswers = 1;
});

// The ledger plugin records every call this client makes. Inside a run it attaches the record to
// the running step; the values of the header and the query parameter below are never recorded.
When("I ask the menu service for the espresso price", async (world: MenuWorld) => {
  const http = HTTP.create({ plugins: [ledgerPlugin()] }).url(world.baseUrl);
  world.response = await http
    .route("v1", "menu", "espresso")
    .param("size", "small")
    .header("Authorization", "Bearer barista-secret-7421")
    .get();
});

When("I ask the menu service for the espresso price, retrying once", async (world: MenuWorld) => {
  const http = HTTP.create({ plugins: [ledgerPlugin()] })
    .url(world.baseUrl)
    .throwOnServerError(true)
    .retry({ attempts: 1, delay: 0 });
  world.response = await http.route("v1", "menu", "espresso").get();
});

Then("the menu service answered with status {int}", (status: number, world: MenuWorld) => {
  ensure(world.response?.status).toBe(status);
});

And("the scenario's ledger holds {int} exchange(s)", (count: number) => {
  ensure(scenarioExchanges()).toHaveLength(count);
});

// Closes the service, so a scenario never leaves a listener behind.
AfterScenario(async ({ world }) => {
  const server = world.server;
  if (!server) {
    return;
  }
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});
