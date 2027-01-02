import { createServer } from "node:http";

import { defineSuite } from "@autometa/autometa";
import "@autometa/playwright-loader/world";
import { act, defineRoles, participants } from "@autometa/playwright/ui";

/** A site that signs in by `/login?as=`, and says who the session cookie is. */
const startSite = async () => {
  const logins: string[] = [];
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname === "/login") {
      const who = url.searchParams.get("as") ?? "";
      logins.push(who);
      response.writeHead(303, { "set-cookie": `session=${who}; Path=/`, location: "/" }).end();
      return;
    }
    const who = /session=(\w+)/u.exec(request.headers.cookie ?? "")?.[1] ?? "nobody";
    response.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><p role="status">${who}</p>`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  return { url: `http://127.0.0.1:${typeof address === "object" && address !== null ? address.port : 0}`, logins, server };
};

const signInAs = (who: string) =>
  act("sign in", async (me) => {
    await me.page.goto(`/login?as=${who}`);
  });

const roles = defineRoles("customer", "barista", "guest");

export const root = defineSuite({
  playwright: ["context"],
  parameterTypes: [roles.participant, roles.role],
  fixtures: ({ fixture, layers }) =>
    layers(
      {
        site: fixture(
          async ({ cleanup }) => {
            const site = await startSite();
            cleanup.add("close the site", () => {
              site.server.closeAllConnections();
              site.server.close();
            });
            return site;
          },
          { scope: "worker" }
        ),
      },
      {
        participants: participants(roles, ({ app }) => ({
          roles: {
            customer: { baseURL: app.site.url, signIn: signInAs("johnny") },
            barista: { baseURL: app.site.url, signIn: signInAs("sara") },
            guest: {
              baseURL: app.site.url,
              signIn: act("sign in", () => {
                throw new Error("the guest desk is closed");
              }),
            },
          },
        })),
      }
    ),
});
export const { Given, Then } = root;

Given("{word} is a {role}", (name, role, { participants }) => participants.bind(name, role));

Then("{participant} is signed in as {string}", async (someone, who, { ensure, app }) => {
  await someone.page.goto("/");
  ensure(await someone.page.getByRole("status").textContent()).toBe(who);
  // Each role signed in once in this worker.
  ensure(app.site.logins.filter((login) => login === "johnny").length).toBeLessThan(2);
});
