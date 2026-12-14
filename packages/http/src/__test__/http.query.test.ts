import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HTTP, HTTPSchemaValidationError, HTTPStatusError } from "../http";
import type { HTTPRequest } from "../http-request";
import type { HTTPTransport, HTTPTransportResponse } from "../transport";
import type { HTTPAdditionalOptions, StatusCode } from "../types";

/**
 * QUERY (the safe, idempotent method that carries a body) against a real server on this machine: Node's own HTTP server
 * parses the method, and the default fetch transport sends the body with it.
 */
interface Seen {
  readonly method: string;
  readonly url: string;
  readonly contentType: string | undefined;
  readonly body: string;
}

const seen: Seen[] = [];
let server: Server;
let baseUrl = "";
let flaky = 0;

const readBody = (request: IncomingMessage): Promise<string> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    request.on("error", reject);
  });

beforeAll(async () => {
  server = createServer((request, response) => {
    void readBody(request).then((body) => {
      seen.push({ method: request.method ?? "", url: request.url ?? "", contentType: request.headers["content-type"], body });
      if (request.method !== "QUERY") {
        response.writeHead(405, { allow: "QUERY" }).end();
        return;
      }
      if (request.url === "/flaky" && (flaky += 1) === 1) {
        response.writeHead(503).end();
        return;
      }
      if (request.url === "/missing") {
        response.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ title: "no such search" }));
        return;
      }
      const filter = JSON.parse(body || "{}") as { status?: string };
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ orders: [{ id: "ord_1", status: filter.status ?? "any" }] }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const named = {
  "~standard": {
    version: 1 as const,
    vendor: "test",
    validate(value: unknown) {
      const orders = (value as { orders?: unknown }).orders;
      return Array.isArray(orders) ? { value: value as { orders: { id: string; status: string }[] } } : { issues: [{ message: "orders must be a list" }] };
    },
  },
};

describe("HTTP QUERY, end to end", () => {
  it("sends the method and the JSON body to a server that answers QUERY", async () => {
    const res = await HTTP.create().url(baseUrl).route("orders", "search").data({ status: "open" }).query();

    expect(res.status).toBe(200);
    expect(res.data).toEqual({ orders: [{ id: "ord_1", status: "open" }] });
    expect(seen.at(-1)).toEqual({
      method: "QUERY",
      url: "/orders/search",
      contentType: "application/json",
      body: '{"status":"open"}',
    });
  });

  it("types the response from .returns(...) like the other verbs", async () => {
    const res = await HTTP.create().url(baseUrl).route("orders", "search").data({ status: "paid" }).returns({ 200: named }).query();

    if (res.status === 200) {
      expect(res.data.orders[0]?.status).toBe("paid");
    } else {
      throw new Error(`expected 200, got ${res.status}`);
    }
  });

  it("validates the body against the schema for its status", async () => {
    await expect(
      HTTP.create().url(baseUrl).route("missing").returns({ 404: named }).query()
    ).rejects.toBeInstanceOf(HTTPSchemaValidationError);
  });

  it("retries a 5xx like any other call", async () => {
    flaky = 0;
    const res = await HTTP.create()
      .url(baseUrl)
      .route("flaky")
      .throwOnServerError(true)
      .retry({ attempts: 1, delay: 0 })
      .data({})
      .query();

    expect(res.status).toBe(200);
    expect(seen.filter((entry) => entry.url === "/flaky" && entry.method === "QUERY")).toHaveLength(2);
  });

  it("names QUERY in a failed status check", async () => {
    const res = await HTTP.create().url(baseUrl).route("missing").data({}).query();

    expect(() => res.expect(200)).toThrowError(HTTPStatusError);
    expect(() => res.expect(200)).toThrowError(/QUERY/);
  });

  it("is refused by a server that does not know the method, which is what the server says, not the client", async () => {
    const res = await HTTP.create().url(baseUrl).route("orders").post();
    expect(res.status).toBe(405);
  });

  it("goes through a transport as the method QUERY with its body, whichever transport it is", async () => {
    const sent: { method: string | undefined; data: unknown }[] = [];
    const transport: HTTPTransport = {
      async send<TRequest, TResponse>(
        request: HTTPRequest<TRequest>,
        _options: HTTPAdditionalOptions<Record<string, unknown>>
      ): Promise<HTTPTransportResponse<TResponse>> {
        sent.push({ method: request.method, data: request.data });
        return { status: 200 as StatusCode, statusText: "OK", headers: {}, data: {} as TResponse };
      },
    };
    await HTTP.create({ transport }).url("https://example.test").data({ q: 1 }).query();
    expect(sent).toEqual([{ method: "QUERY", data: { q: 1 } }]);
  });
});
