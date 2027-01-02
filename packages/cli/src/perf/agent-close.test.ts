// A worker's HTTP client, closed at the end of its load: a request its load abandoned cannot hold the worker's end.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import * as undici from "undici";
import { afterEach, describe, expect, it } from "vitest";

import { closeAgent, dropAgent } from "./agent-close";

let server: Server | undefined;

afterEach(async () => {
  server?.closeAllConnections();
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = undefined;
});

/** A local server whose responses stream and never end. */
const streaming = async (): Promise<string> => {
  server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/plain" });
    const beat = setInterval(() => response.write("."), 20);
    response.on("close", () => clearInterval(beat));
  });
  await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server?.address() as AddressInfo).port}/`;
};

describe("closing a worker's HTTP client", () => {
  it("goes on once the bound is over though a request still streams", async () => {
    const url = await streaming();
    const agent = new undici.Agent();
    const response = await undici.request(url, { dispatcher: agent });
    // The load abandoned it: nothing reads it to its end.
    response.body.resume();
    const began = performance.now();
    await closeAgent(agent, 150);
    const took = performance.now() - began;
    expect(took).toBeGreaterThanOrEqual(140);
    expect(took).toBeLessThan(1000);
    // The worker exits next, which drops it; here, the client is destroyed instead.
    await agent.destroy();
  });

  it("closes at once when nothing is in flight", async () => {
    const agent = new undici.Agent();
    const began = performance.now();
    await closeAgent(agent, 5_000);
    expect(performance.now() - began).toBeLessThan(100);
  });
});

describe("dropping the command's HTTP client once a load is over", () => {
  const connections = (): Promise<number> =>
    new Promise((resolve, reject) => server?.getConnections((error, count) => (error ? reject(error) : resolve(count))));

  it("drops a request still streaming, at once, so nothing holds the process open", async () => {
    const url = await streaming();
    const agent = new undici.Agent();
    const response = await undici.request(url, { dispatcher: agent });
    response.body.on("error", () => undefined);
    response.body.resume();
    expect(await connections()).toBe(1);
    const began = performance.now();
    await dropAgent(agent, 5_000);
    expect(performance.now() - began).toBeLessThan(1000);
    // The server sees the connection go.
    await expect.poll(connections, { timeout: 2_000 }).toBe(0);
  });

  it("goes on once the bound is over if dropping never settles", async () => {
    const began = performance.now();
    await dropAgent({ destroy: () => new Promise<void>(() => undefined) }, 150);
    const took = performance.now() - began;
    expect(took).toBeGreaterThanOrEqual(140);
    expect(took).toBeLessThan(1000);
  });
});
