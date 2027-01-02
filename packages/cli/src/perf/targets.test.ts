import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { HTTP } from "@autometa/http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AM3601, installTargetGuard, matchesTargets, type TargetRefusal } from "./targets";

describe("a load's targets", () => {
  it("let through an origin they list: scheme, host and port, a default port as written or not", () => {
    const targets = ["http://127.0.0.1:4000", "https://api.example.test"];
    expect(matchesTargets(targets, new URL("http://127.0.0.1:4000/menu?x=1"))).toBe(true);
    expect(matchesTargets(targets, new URL("https://api.example.test:443/orders"))).toBe(true);
    expect(matchesTargets(targets, new URL("http://127.0.0.1:4001/menu"))).toBe(false);
    expect(matchesTargets(targets, new URL("https://127.0.0.1:4000/menu"))).toBe(false);
    expect(matchesTargets(targets, new URL("http://api.example.test/orders"))).toBe(false);
  });

  it("match a subdomain with a leading *., never the bare domain or another scheme", () => {
    const targets = ["https://*.staging.example.test"];
    expect(matchesTargets(targets, new URL("https://cafe.staging.example.test/menu"))).toBe(true);
    expect(matchesTargets(targets, new URL("https://eu.cafe.staging.example.test/menu"))).toBe(true);
    expect(matchesTargets(targets, new URL("https://staging.example.test/menu"))).toBe(false);
    expect(matchesTargets(targets, new URL("https://evilstaging.example.test/menu"))).toBe(false);
    expect(matchesTargets(targets, new URL("http://cafe.staging.example.test/menu"))).toBe(false);
  });

  it("do not imply loopback", () => {
    expect(matchesTargets(["https://api.example.test"], new URL("http://localhost:4000/"))).toBe(false);
    expect(matchesTargets(["https://api.example.test"], new URL("http://127.0.0.1/"))).toBe(false);
  });
});

describe("the target guard", () => {
  let server: Server;
  let listed = "";
  let unlisted = "";
  let hits = 0;
  beforeAll(async () => {
    server = createServer((_request, response) => {
      hits += 1;
      response.end("{}");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    listed = `http://127.0.0.1:${port}`;
    // The same server under another name: a request that reached it would be counted.
    unlisted = `http://localhost:${port}`;
  });
  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it("refuses an unlisted origin before it is sent, from a client and from fetch, and tells the load once", async () => {
    const refusals: TargetRefusal[] = [];
    const guard = installTargetGuard({ targets: [listed], environment: "load", onRefused: (refusal) => void refusals.push(refusal) });
    try {
      await HTTP.create().url(listed).route("menu").get();
      const fromClient = await HTTP.create().url(unlisted).route("menu").get().catch((error: unknown) => error);
      const fromFetch = await fetch(`${unlisted}/menu`).catch((error: unknown) => error);
      expect(fromClient).toMatchObject({ code: AM3601 });
      expect(fromFetch).toMatchObject({ code: AM3601 });
      expect((fromClient as Error).message).toBe(
        `${AM3601}: A request went to ${unlisted}, which the "load" environment's perf.targets does not list (${listed}). ` +
          `The load stopped before sending it. Add the origin to environments.load.perf.targets if the load should reach it.`
      );
    } finally {
      guard.uninstall();
    }
    expect(hits).toBe(1);
    expect(refusals.map((refusal) => `${refusal.method} ${refusal.origin}`)).toEqual([`GET ${unlisted}`]);
    // Uninstalled, nothing is refused.
    expect((await fetch(`${unlisted}/menu`)).status).toBe(200);
  });
});
