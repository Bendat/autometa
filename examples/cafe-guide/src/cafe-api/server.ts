/**
 * The café's two services, in process, on loopback ports the operating system picks. The guide's suite starts them from a
 * worker fixture (see `src/suite.ts`), so the example needs no network and no service to run first. Set `CAFE_URL` and
 * `LOYALTY_URL` and the same scenarios run against real deployments instead.
 *
 * - **café**: `GET /menu`, `GET /menu/<drink>`, `POST /orders`, `GET /orders/<id>`, `GET /health`. A call without the right
 *   `api-key` header is a 401. A decaf is sold out (409), and a voucher is not accepted yet (501).
 * - **loyalty**: `GET /cards/<holder>`. A call without an `x-loyalty-key` header is a 401. The card of Sam is slow to wake: the
 *   first call to it is a 503, and every later one is a 200. That is the flaky behaviour chapter 15 retries.
 */
import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { DRINKS, PRICES } from "../menu";

export interface CafeApi {
  /** The café service's base URL. */
  readonly url: string;
  /** The loyalty service's base URL. */
  readonly loyaltyUrl: string;
  close(): Promise<void>;
}

interface OrderRequest {
  readonly drink: string;
  readonly quantity?: number;
  readonly customer?: string;
  readonly payment?: string;
}

const send = (res: ServerResponse, status: number, body: unknown): void => {
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
};

const readBody = (req: IncomingMessage): Promise<unknown> =>
  new Promise((resolve, reject) => {
    let text = "";
    req.setEncoding("utf8");
    req.on("data", (chunk: string) => (text += chunk));
    req.on("error", reject);
    req.on("end", () => {
      resolve(text === "" ? undefined : JSON.parse(text));
    });
  });

const listen = async (server: Server, port = 0): Promise<string> => {
  await new Promise<void>((resolve, reject) => {
    // A port that is taken is an error to report, not an unhandled event.
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};

/** `port` is the café's, for a load, whose config has to name its origin. Unset, the operating system picks one. */
export async function startCafeApi(options: { readonly apiKey: string; readonly port?: number }): Promise<CafeApi> {
  const placed = new Map<string, Record<string, unknown>>();

  const cafe = createServer((req, res) => {
    void (async () => {
      const path = new URL(req.url ?? "/", "http://cafe").pathname;
      if (path === "/health") {
        return send(res, 200, { ok: true });
      }
      if (req.headers["api-key"] !== options.apiKey) {
        return send(res, 401, { error: "a valid api-key header is needed" });
      }
      const [, area, rest] = path.split("/");
      if (req.method === "GET" && path === "/menu") {
        return send(res, 200, DRINKS.map((drink) => ({ drink, price: PRICES[drink] })));
      }
      if (req.method === "GET" && area === "menu" && rest !== undefined) {
        const price = PRICES[rest as keyof typeof PRICES];
        return price === undefined ? send(res, 404, { error: `no ${rest} on the menu` }) : send(res, 200, { drink: rest, price });
      }
      if (req.method === "POST" && area === "orders") {
        const order = (await readBody(req)) as OrderRequest;
        if (order.drink === "decaf") {
          return send(res, 409, { error: "OUT_OF_STOCK", reason: "Inventory depleted for decaf" });
        }
        if (order.payment === "voucher") {
          return send(res, 501, { error: "PAYMENT_NOT_SUPPORTED", reason: "Vouchers are not accepted" });
        }
        const price = PRICES[order.drink as keyof typeof PRICES];
        if (price === undefined) {
          return send(res, 404, { error: `no ${order.drink} on the menu` });
        }
        const quantity = order.quantity ?? 1;
        const created = {
          id: randomUUID(),
          drink: order.drink,
          quantity,
          customer: order.customer ?? "a walk-in customer",
          status: "queued",
          total: price * quantity,
        };
        placed.set(created.id, created);
        return send(res, 201, created);
      }
      if (req.method === "GET" && area === "orders" && rest !== undefined) {
        const stored = placed.get(decodeURIComponent(rest));
        return stored ? send(res, 200, stored) : send(res, 404, { error: "order not found" });
      }
      send(res, 404, { error: `nothing at ${path}` });
    })();
  });

  let sleepers = new Set(["Sam"]);
  const loyalty = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://loyalty").pathname;
    const key = req.headers["x-loyalty-key"];
    if (typeof key !== "string" || key === "") {
      return send(res, 401, { error: "an x-loyalty-key header is needed" });
    }
    const [, area, holder] = path.split("/");
    if (req.method === "GET" && area === "cards" && holder !== undefined) {
      const name = decodeURIComponent(holder);
      if (sleepers.has(name)) {
        sleepers = new Set([...sleepers].filter((sleeper) => sleeper !== name));
        return send(res, 503, { error: "the loyalty service is waking up" });
      }
      return send(res, 200, { holder: name, stamps: 4 });
    }
    send(res, 404, { error: `nothing at ${path}` });
  });

  const [url, loyaltyUrl] = [await listen(cafe, options.port), await listen(loyalty)];
  return {
    url,
    loyaltyUrl,
    close: async () => {
      for (const server of [cafe, loyalty]) {
        server.closeAllConnections();
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    },
  };
}
