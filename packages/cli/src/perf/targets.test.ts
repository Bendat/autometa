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

describe("a request's signal under the target guard", () => {
  let server: Server;
  let listed = "";
  beforeAll(async () => {
    // `/held` never answers: only a signal ends a request to it.
    server = createServer((request, response) => {
      if (request.url === "/held") return;
      response.end("{}");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    listed = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  const guarded = async (body: (guard: ReturnType<typeof installTargetGuard>) => Promise<void>): Promise<void> => {
    const guard = installTargetGuard({ targets: [listed], environment: "load", onRefused: () => undefined });
    try {
      await body(guard);
    } finally {
      guard.uninstall();
    }
  };
  const isAbort = (error: unknown): boolean =>
    error instanceof Error && (error.name === "AbortError" || /abort|cancel/iu.test(`${error.message} ${String(error.cause)}`));

  it("follows fetch's rule: a signal given to the call replaces the Request's, so an aborted Request can be sent again", async () => {
    const stale = new Request(`${listed}/menu`, { signal: AbortSignal.abort() });
    // As a functional run sends it.
    expect((await fetch(stale, { signal: new AbortController().signal })).status).toBe(200);
    // A null one removes it.
    expect((await fetch(stale, { signal: null })).status).toBe(200);
    await guarded(async () => {
      expect((await fetch(stale, { signal: new AbortController().signal })).status).toBe(200);
      expect((await fetch(stale, { signal: null })).status).toBe(200);
    });
  });

  it("still ends a request whose own signal was aborted, given to the call or held by its Request", async () => {
    await guarded(async () => {
      const fromCall = await fetch(`${listed}/menu`, { signal: AbortSignal.abort() }).catch((error: unknown) => error);
      const fromRequest = await fetch(new Request(`${listed}/menu`, { signal: AbortSignal.abort() })).catch((error: unknown) => error);
      expect([isAbort(fromCall), isAbort(fromRequest)]).toEqual([true, true]);
    });
  });

  it("ends every request still in flight when the load is over, whatever signal it came with", async () => {
    await guarded(async (guard) => {
      const inFlight = [
        fetch(`${listed}/held`),
        fetch(`${listed}/held`, { signal: new AbortController().signal }),
        fetch(new Request(`${listed}/held`)),
        fetch(new Request(`${listed}/held`, { signal: new AbortController().signal })),
        fetch(new Request(`${listed}/held`, { signal: AbortSignal.abort() }), { signal: new AbortController().signal }),
      ].map((sent) => sent.then(() => "answered", (error: unknown) => (isAbort(error) ? "cancelled" : String(error))));
      await new Promise((resolve) => setTimeout(resolve, 50));
      guard.abandon();
      expect(await Promise.all(inFlight)).toEqual(["cancelled", "cancelled", "cancelled", "cancelled", "cancelled"]);
      // One sent after the load is over is cancelled at once: the end is a state, not an event it could miss.
      const late = await fetch(`${listed}/menu`).then(() => "answered", (error: unknown) => (isAbort(error) ? "cancelled" : String(error)));
      expect(late).toBe("cancelled");
    });
  });
});
