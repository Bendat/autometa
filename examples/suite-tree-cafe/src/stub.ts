/**
 * The cafe's two services, in process, on loopback ports the operating system picks. A worker starts them once (see
 * the `stub` fixture in `suite.ts`), so the example needs no network and no service to run first. Set `CAFE_URL` and
 * `LOYALTY_URL` and the same scenarios run against real deployments instead.
 *
 * - **cafe**: `GET /menu/<drink>`, `POST /orders`, `GET /bills/total`, `POST /bills/stamps`, `GET /health`. A request
 *   without the right `api-key` header is a 401.
 * - **loyalty**: `GET /cards/<name>`. A request without an `x-loyalty-key` header is a 401.
 *
 * Every answer says which path and which key it saw, so a step can check what the client really sent.
 */
import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

const PRICES: Readonly<Record<string, number>> = { espresso: 3, latte: 4, cortado: 4 };

export interface Stub {
  /** The cafe service's base URL. */
  readonly url: string;
  /** The loyalty service's base URL. */
  readonly loyaltyUrl: string;
  close(): Promise<void>;
}

const send = (res: ServerResponse, status: number, body: unknown): void => {
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
};

const readBody = (req: IncomingMessage): Promise<unknown> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("error", reject);
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      resolve(text === "" ? undefined : JSON.parse(text));
    });
  });

const listen = async (server: Server): Promise<string> => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};

export async function startStub(keys: { readonly apiKey: string }): Promise<Stub> {
  const placedOrders = new Map<string, Record<string, unknown>>();
  const cafe = createServer((req, res) => {
    void (async () => {
      const path = new URL(req.url ?? "/", "http://stub").pathname;
      const key = req.headers["api-key"];
      if (path !== "/health" && key !== keys.apiKey) {
        return send(res, 401, { error: "a valid api-key header is needed" });
      }
      const [, area, rest] = path.split("/");
      if (req.method === "GET" && area === "menu" && rest !== undefined) {
        const price = PRICES[rest];
        return price === undefined ? send(res, 404, { error: `no ${rest} on the menu` }) : send(res, 200, { drink: rest, price, path, key });
      }
      if (req.method === "POST" && area === "orders") {
        const order = (await readBody(req)) as { drink: string; quantity?: number; size?: string; shots?: number; outOfStock?: boolean };
        if (order.drink === "decaf" || order.outOfStock === true) {
          return send(res, 409, { error: "OUT_OF_STOCK", reason: `Inventory depleted for ${order.drink}` });
        }
        const id = randomUUID();
        const quantity = order.quantity ?? 1;
        const created = {
          id,
          drink: order.drink,
          quantity,
          size: order.size ?? "12oz",
          shots: order.shots ?? 1,
          status: "queued",
          total: (PRICES[order.drink] ?? 4) * quantity,
          path,
          key,
        };
        placedOrders.set(id, created);
        return send(res, 201, created);
      }
      if (req.method === "GET" && area === "orders" && rest !== undefined) {
        const stored = placedOrders.get(decodeURIComponent(rest));
        return stored ? send(res, 200, stored) : send(res, 404, { error: "order not found" });
      }
      if (req.method === "GET" && path === "/bills/total") {
        return send(res, 200, { total: 12, path });
      }
      if (req.method === "POST" && path === "/bills/stamps") {
        return send(res, 201, { card: "card-1", path });
      }
      if (path === "/health") {
        return send(res, 200, { ok: true, path });
      }
      send(res, 404, { error: `nothing at ${path}` });
    })();
  });
  const loyalty = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://stub").pathname;
    const key = req.headers["x-loyalty-key"];
    if (typeof key !== "string" || key === "") {
      return send(res, 401, { error: "an x-loyalty-key header is needed" });
    }
    const [, area, holder] = path.split("/");
    if (req.method === "GET" && area === "cards" && holder !== undefined) {
      return send(res, 200, { holder: decodeURIComponent(holder), stamps: 4, path, key });
    }
    send(res, 404, { error: `nothing at ${path}` });
  });
  const [url, loyaltyUrl] = [await listen(cafe), await listen(loyalty)];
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
