import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createFetchTransport } from "../fetch-transport";
import { HTTP } from "../http";
import { createUndiciTransport, undiciFetch } from "../undici";
import { Agent } from "undici";

let server: Server;
let base: string;

beforeAll(async () => {
  server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      if (request.url === "/old-menu") {
        response.writeHead(302, { location: "/menu" });
        return response.end("moved");
      }
      if (request.url === "/orders" && request.method === "POST") {
        response.writeHead(201, { "content-type": "application/json", "set-cookie": ["a=1", "b=2"] });
        return response.end(JSON.stringify({ received: JSON.parse(body), till: request.headers["x-till"] }));
      }
      if (request.url === "/slow") {
        return setTimeout(() => response.end("late"), 2000);
      }
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ items: ["espresso", "latte"] }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("the undici transport (D-210)", () => {
  it("sends through the ordinary client: a GET, a POST with JSON and headers, a followed redirect", async () => {
    const transport = createUndiciTransport();
    try {
      const http = HTTP.create({ transport }).url(base);
      const menu = await http.route("old-menu").get<{ items: string[] }>();
      expect(menu.status).toBe(200);
      expect(menu.data.items).toEqual(["espresso", "latte"]);
      expect(menu.redirects?.map((hop) => hop.status)).toEqual([302]);
      const order = await http.route("orders").header("x-till", "3").data({ item: "latte" }).post<{ received: unknown; till: string }>();
      expect(order.status).toBe(201);
      expect(order.statusText).toBe("Created");
      expect(order.data).toEqual({ received: { item: "latte" }, till: "3" });
    } finally {
      await transport.close();
    }
  });

  it("rejects a refused connection as fetch does: fetch failed, with the code on its cause", async () => {
    const agent = new Agent();
    // A port that was free a moment ago: nothing listens there.
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, "127.0.0.1", resolve));
    const port = (closed.address() as AddressInfo).port;
    await new Promise<void>((resolve) => closed.close(() => resolve()));
    const refused = `http://127.0.0.1:${port}/menu`;
    const viaUndici = await undiciFetch(agent)(refused).then(() => undefined, (error: unknown) => error as TypeError & { cause?: { code?: string } });
    const viaFetch = await fetch(refused).then(() => undefined, (error: unknown) => error as TypeError & { cause?: { code?: string } });
    expect(viaUndici).toBeInstanceOf(TypeError);
    expect(viaUndici?.message).toBe(viaFetch?.message);
    expect(viaFetch?.cause?.code).toBe("ECONNREFUSED");
    expect(viaUndici?.cause?.code).toBe(viaFetch?.cause?.code);
    await agent.close();
  });

  it("rejects an aborted request with the signal's reason, as fetch does", async () => {
    const agent = new Agent();
    const controller = new AbortController();
    const reason = new Error("the load stopped");
    setTimeout(() => controller.abort(reason), 50);
    await expect(undiciFetch(agent)(`${base}/slow`, { signal: controller.signal })).rejects.toBe(reason);
    await agent.close();
  });

  it("gives the same response as the fetch transport for the same request", async () => {
    const transport = createUndiciTransport({ connections: 2 });
    try {
      const viaUndici = await HTTP.create({ transport }).url(base).route("orders").data({ item: "mocha" }).post();
      const viaFetch = await HTTP.create({ transport: createFetchTransport() }).url(base).route("orders").data({ item: "mocha" }).post();
      expect(viaUndici.status).toBe(viaFetch.status);
      expect(viaUndici.data).toEqual(viaFetch.data);
      expect(viaUndici.headers["content-type"]).toBe(viaFetch.headers["content-type"]);
    } finally {
      await transport.close();
    }
  });

  it("fails a refused request through the client exactly as the fetch transport does", async () => {
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${(closed.address() as AddressInfo).port}`;
    await new Promise<void>((resolve) => closed.close(() => resolve()));
    const transport = createUndiciTransport();
    const failure = async (client: HTTP) =>
      client.url(url).route("menu").get().then(() => undefined, (error: unknown) => error as Error & { code?: string; name: string });
    try {
      const viaUndici = await failure(HTTP.create({ transport }));
      const viaFetch = await failure(HTTP.create({ transport: createFetchTransport() }));
      expect(viaUndici?.name).toBe(viaFetch?.name);
      expect(viaUndici?.code).toBe(viaFetch?.code);
      expect(viaUndici?.message).toBe(viaFetch?.message);
    } finally {
      await transport.close();
    }
  });
});
