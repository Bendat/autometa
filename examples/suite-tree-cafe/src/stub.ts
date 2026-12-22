/**
 * The cafe's two services, in process, on loopback ports the operating system picks. A worker starts them once (see
 * the `stub` fixture in `suite.ts`), so the example needs no network and no service to run first. Set `CAFE_URL` and
 * `LOYALTY_URL` and the same scenarios run against real deployments instead.
 *
 * - **cafe**: `GET /menu/<drink>`, `POST /orders`, `GET /bills/total`, `POST /bills/stamps`, `GET /health`. A request
 *   without the right `api-key` header is a 401. The orders also have a list (`GET /orders?drink=`), a read, and the
 *   changes only a signed-in barista may make (`PUT`, `PATCH` and `DELETE /orders/<id>`, with the bearer token that
 *   `POST /auth/tokens` hands out). `ANY /echo` answers with what it was sent, for the technical HTTP steps.
 *   `POST /events/deliveries` takes a Pub/Sub push, and `GET /events/stockroom/<delivery>` answers as a pull does with what
 *   the cafe published about it.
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
    let text = "";
    req.setEncoding("utf8");
    req.on("data", (chunk: string) => (text += chunk));
    req.on("error", reject);
    req.on("end", () => {
      if (text === "") return resolve(undefined);
      // Text is passed on as text, so the echo can show what a text body looked like on arrival.
      resolve(String(req.headers["content-type"]).includes("json") ? JSON.parse(text) : text);
    });
  });

const listen = async (server: Server): Promise<string> => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};

interface OrderInput {
  readonly drink?: unknown;
  readonly quantity?: unknown;
  readonly size?: unknown;
  readonly shots?: unknown;
  readonly status?: unknown;
  readonly outOfStock?: boolean;
}

/** What is wrong with an order's fields, by field name; empty when nothing is. A field the order leaves out is not checked unless `needed`. */
const invalidFields = (order: OrderInput, needed: boolean): Record<string, string> => {
  const fields: Record<string, string> = {};
  if (order.drink === undefined ? needed : typeof order.drink !== "string" || order.drink === "") {
    fields["drink"] = "is required";
  }
  if (order.quantity !== undefined && !(Number.isInteger(order.quantity) && (order.quantity as number) >= 1)) {
    fields["quantity"] = "must be a whole number of at least 1";
  }
  return fields;
};

/** The body a Pub/Sub push subscription POSTs: the message's `data` is base64 text. */
interface PushDelivery {
  readonly message: { readonly data: string; readonly messageId: string; readonly attributes?: Record<string, string> };
}

const STATUSES: ReadonlySet<unknown> = new Set(["queued", "brewing", "ready"]);

export async function startStub(keys: { readonly apiKey: string }): Promise<Stub> {
  const placedOrders = new Map<string, Record<string, unknown>>();
  const tokens = new Set<string>();
  // What the cafe published about each delivery, by the id of the message that announced it.
  const published = new Map<string, { readonly data: string; readonly attributes?: Record<string, string> }>();
  const cafe = createServer((req, res) => {
    void (async () => {
      const path = new URL(req.url ?? "/", "http://stub").pathname;
      const key = req.headers["api-key"];
      if (path !== "/health" && key !== keys.apiKey) {
        return send(res, 401, { error: "a valid api-key header is needed" });
      }
      const [, area, rest] = path.split("/");
      const url = new URL(req.url ?? "/", "http://stub");
      if (area === "echo") {
        const body = await readBody(req);
        const seen = Object.fromEntries(
          Object.entries(req.headers).filter(([name]) => name.startsWith("x-") || name === "accept" || name === "content-type")
        );
        return send(res, 200, { method: req.method, path, query: Object.fromEntries(url.searchParams), headers: seen, body: body ?? null });
      }
      if (req.method === "POST" && path === "/events/deliveries") {
        const { message } = (await readBody(req)) as PushDelivery;
        const notice = JSON.parse(Buffer.from(message.data, "base64").toString()) as { item?: unknown; cartons?: unknown };
        if (typeof notice.item !== "string" || !Number.isInteger(notice.cartons) || (notice.cartons as number) < 1) {
          return send(res, 400, { error: "VALIDATION_FAILED", fields: { cartons: "must be a whole number of at least 1" } });
        }
        const event = { type: "stock.received", item: notice.item, cartons: notice.cartons };
        published.set(message.messageId, {
          data: Buffer.from(JSON.stringify(event)).toString("base64"),
          ...(message.attributes ? { attributes: message.attributes } : {}),
        });
        return send(res, 200, { delivery: message.messageId });
      }
      if (req.method === "GET" && area === "events" && rest === "stockroom") {
        const message = published.get(decodeURIComponent(path.split("/")[3] ?? ""));
        return send(res, 200, { receivedMessages: message ? [{ ackId: randomUUID(), message }] : [] });
      }
      if (req.method === "GET" && area === "available" && rest !== undefined) {
        return send(res, 200, PRICES[rest] !== undefined);
      }
      if (req.method === "POST" && path === "/auth/tokens") {
        const { user } = ((await readBody(req)) ?? {}) as { user?: string };
        if (typeof user !== "string" || user === "") {
          return send(res, 400, { error: "VALIDATION_FAILED", fields: { user: "is required" } });
        }
        const token = `tok_${randomUUID()}`;
        tokens.add(token);
        return send(res, 201, { token, user });
      }
      if (req.method === "OPTIONS" && area === "orders") {
        return res.writeHead(204, { allow: "GET, HEAD, POST, PUT, PATCH, DELETE, QUERY, OPTIONS" }).end();
      }
      if ((req.method === "GET" || req.method === "HEAD") && path === "/orders") {
        const drink = url.searchParams.get("drink");
        const orders = [...placedOrders.values()].filter((order) => drink === null || order["drink"] === drink);
        return send(res, 200, { orders, count: orders.length });
      }
      if (["PUT", "PATCH", "DELETE"].includes(req.method ?? "") && area === "orders" && rest !== undefined) {
        const bearer = /^Bearer (\S+)$/.exec(req.headers["authorization"] ?? "")?.[1];
        if (bearer === undefined || !tokens.has(bearer)) {
          return send(res, 401, { error: "a bearer token from POST /auth/tokens is needed" });
        }
        const id = decodeURIComponent(rest);
        const stored = placedOrders.get(id);
        if (stored === undefined) {
          return send(res, 404, { error: "order not found" });
        }
        if (req.method === "DELETE") {
          placedOrders.delete(id);
          return res.writeHead(204).end();
        }
        const change = ((await readBody(req)) ?? {}) as OrderInput;
        const fields = invalidFields(change, req.method === "PUT");
        if (change.status !== undefined && !STATUSES.has(change.status)) {
          fields["status"] = "must be queued, brewing or ready";
        }
        if (Object.keys(fields).length > 0) {
          return send(res, 400, { error: "VALIDATION_FAILED", fields });
        }
        const quantity = (change.quantity as number | undefined) ?? (req.method === "PUT" ? 1 : (stored["quantity"] as number));
        const drink = (change.drink as string | undefined) ?? (stored["drink"] as string);
        const changed = {
          ...stored,
          drink,
          quantity,
          size: change.size ?? (req.method === "PUT" ? "12oz" : stored["size"]),
          shots: change.shots ?? (req.method === "PUT" ? 1 : stored["shots"]),
          status: change.status ?? stored["status"],
          total: (PRICES[drink] ?? 4) * quantity,
          path,
        };
        placedOrders.set(id, changed);
        return send(res, 200, changed);
      }
      if (req.method === "GET" && area === "menu" && rest !== undefined) {
        const price = PRICES[rest];
        return price === undefined ? send(res, 404, { error: `no ${rest} on the menu` }) : send(res, 200, { drink: rest, price, path, key });
      }
      if (req.method === "POST" && area === "orders") {
        const order = ((await readBody(req)) ?? {}) as { drink: string; quantity?: number; size?: string; shots?: number; outOfStock?: boolean };
        const fields = invalidFields(order, true);
        if (Object.keys(fields).length > 0) {
          return send(res, 400, { error: "VALIDATION_FAILED", fields });
        }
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
      if ((req.method === "GET" || req.method === "HEAD") && area === "orders" && rest !== undefined) {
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
        return send(res, 200, { ok: true, path, url: `http://${req.headers.host}` });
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
