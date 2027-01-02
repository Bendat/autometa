/**
 * The café's site, in process on a loopback port: customers order on it and baristas work the order board. Who is
 * signed in is a `session` cookie, so each participant's browser context is signed in as itself.
 *
 * - `GET /sign-in`: the sign-in form; `GET /login?email=` signs in and goes to the menu.
 * - `GET /menu`: who is signed in, and an order form; `POST /orders` places an order and goes to it.
 * - `GET /orders/<number>`: the order's status, for the customer who placed it.
 * - `GET /board`: every open order, for a barista; `POST /orders/<number>/ready` calls one.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export interface Shop {
  readonly url: string;
  close(): Promise<void>;
}

interface Order {
  readonly number: string;
  readonly drink: string;
  readonly customer: string;
  status: "Preparing" | "Ready to collect";
}

const BARISTAS = /@staff\./;

const sessionOf = (req: IncomingMessage): string | undefined => {
  const found = (req.headers.cookie ?? "").split(";").map((part) => part.trim().split("=")).find(([name]) => name === "session");
  return found?.[1] === undefined ? undefined : decodeURIComponent(found[1]);
};

const html = (res: ServerResponse, title: string, body: string, status = 200): void => {
  res.writeHead(status, { "content-type": "text/html" }).end(`<!doctype html><title>${title}</title><body>${body}</body>`);
};

const redirect = (res: ServerResponse, location: string, cookie?: string): void => {
  res.writeHead(303, { location, ...(cookie === undefined ? {} : { "set-cookie": cookie }) }).end();
};

const formOf = (req: IncomingMessage): Promise<URLSearchParams> =>
  new Promise((resolve, reject) => {
    let text = "";
    req.setEncoding("utf8");
    req.on("data", (chunk: string) => (text += chunk));
    req.on("error", reject);
    req.on("end", () => resolve(new URLSearchParams(text)));
  });

export async function startShop(): Promise<Shop> {
  const orders = new Map<string, Order>();
  const server: Server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", "http://localhost");
      const who = sessionOf(req);
      const ready = /^\/orders\/(A\d+)\/ready$/.exec(url.pathname);
      const order = /^\/orders\/(A\d+)$/.exec(url.pathname);
      if (url.pathname === "/sign-in") {
        return html(res, "Sign in", `<form action="/login" aria-label="Sign in"><label>Email <input name="email"></label><button>Sign in</button></form>`);
      }
      if (url.pathname === "/login") {
        const email = url.searchParams.get("email") ?? "";
        return redirect(res, BARISTAS.test(email) ? "/board" : "/menu", `session=${encodeURIComponent(email)}; Path=/`);
      }
      if (url.pathname === "/menu") {
        return html(
          res,
          "Menu",
          `<p role="status">${who === undefined ? "Signed out" : `Signed in as ${who}`}</p>
           <form method="post" action="/orders" aria-label="Order"><label>Drink <input name="drink"></label><button>Order to collect</button></form>`
        );
      }
      if (url.pathname === "/orders" && req.method === "POST") {
        const drink = (await formOf(req)).get("drink") ?? "";
        const number = `A${orders.size + 1}`;
        orders.set(number, { number, drink, customer: who ?? "a visitor", status: "Preparing" });
        return redirect(res, `/orders/${number}`);
      }
      if (ready && req.method === "POST" && who !== undefined && BARISTAS.test(who)) {
        const found = orders.get(ready[1] as string);
        if (found) found.status = "Ready to collect";
        return redirect(res, "/board");
      }
      if (order) {
        const found = orders.get(order[1] as string);
        if (!found || found.customer !== who) return html(res, "Not found", "<h1>No such order</h1>", 404);
        return html(res, "Your order", `<h1 data-testid="order-number">${found.number}</h1><p role="status">${found.status}</p>`);
      }
      if (url.pathname === "/board") {
        if (who === undefined || !BARISTAS.test(who)) return html(res, "Staff only", "<h1>Staff only</h1>", 403);
        const tickets = [...orders.values()]
          .filter(({ status }) => status === "Preparing")
          .map(
            ({ number, drink, customer }) =>
              `<li><span data-testid="ticket-number">${number}</span> <span data-testid="ticket-drink">${drink}</span> for <span data-testid="ticket-customer">${customer}</span>
               <form method="post" action="/orders/${number}/ready"><button>Ready</button></form></li>`
          );
        return html(res, "Order board", `<h1>Order board</h1><ul aria-label="Tickets">${tickets.join("")}</ul>`);
      }
      return html(res, "Not found", "<h1>Not found</h1>", 404);
    })().catch((error: unknown) => res.writeHead(500).end(String(error)));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
