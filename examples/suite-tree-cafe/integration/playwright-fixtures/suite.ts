import { createServer } from "node:http";

import { defineSuite } from "@autometa/autometa";
import "@autometa/playwright-loader/world";

export const root = defineSuite({
  fixtures: ({ fixture }) => ({
    // A server on loopback for the `request` scenario: no network.
    server: fixture(
      async ({ cleanup }) => {
        const server = createServer((_request, response) => response.end("open"));
        await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
        cleanup.add("close the server", () => {
          server.closeAllConnections();
          server.close();
        });
        const address = server.address();
        return `http://127.0.0.1:${typeof address === "object" && address !== null ? address.port : 0}`;
      },
      { scope: "worker" }
    ),
    // A scenario's fixture has Playwright's too.
    browser: fixture(({ browserName }) => browserName),
  }),
});
export const { When } = root;

// So have a scenario's hooks.
root.Before(async ({ request, app, ensure }) => {
  ensure((await request.get(app.server)).ok()).toBe(true);
});
root.After(({ browserName, ensure }) => {
  ensure(browserName).toBe("chromium");
});

When("the door is asked over request", async (world) => {
  world.ensure(world.app.browser).toBe("chromium");
  const answer = await (await world.request.get(world.app.server)).text();
  world.ensure(answer).toBe("open");
});

When("the sign is put up on the page", async function () {
  await this.page.setContent("<p>open</p>");
  this.ensure(await this.page.locator("p").textContent()).toBe("open");
  // The node declares `page` alone, and has the page's context with it.
  this.ensure(this.context.pages()).toContain(this.page);
});
