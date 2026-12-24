/**
 * The guard over the dispatchers a suite may set as the global one (PF35), and over `fetch` inputs that are not a string,
 * a `URL` or a `Request`. One loopback server: `listed` is in the targets, and also answers as an HTTP proxy; the same
 * server under the name `localhost` is not, and counts what reaches it.
 */
import { createServer, type Server } from "node:http";
import { connect, type AddressInfo } from "node:net";

import { getEventDispatcher, type TestEvent } from "@autometa/events";
import {
  Agent,
  Client,
  EnvHttpProxyAgent,
  getGlobalDispatcher,
  interceptors,
  ProxyAgent,
  request,
  RetryAgent,
  setGlobalDispatcher,
  type Dispatcher,
} from "undici";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { AM3601, installTargetGuard, type TargetRefusal } from "./targets";

let server: Server;
let listed = "";
let unlisted = "";
let hits = 0;

beforeAll(async () => {
  server = createServer((request, response) => {
    // Only the listed origin is asked to move: a hit at `unlisted` is counted.
    if (request.headers.host?.startsWith("127.0.0.1") && request.url === "/moved") {
      response.writeHead(302, { location: `${unlisted}/menu` });
      response.end();
      return;
    }
    if (request.headers.host?.startsWith("localhost")) hits += 1;
    response.end("{}");
  });
  // A proxy that tunnels is asked to CONNECT: the tunnel is to this server itself.
  server.on("connect", (_request, client, head) => {
    const upstream = connect((server.address() as AddressInfo).port, "127.0.0.1", () => {
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      upstream.write(head);
      upstream.pipe(client);
      client.pipe(upstream);
    });
    upstream.on("error", () => client.destroy());
    client.on("error", () => upstream.destroy());
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  listed = `http://127.0.0.1:${port}`;
  unlisted = `http://localhost:${port}`;
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});
beforeEach(() => {
  hits = 0;
});

const guardListed = () => installTargetGuard({ targets: [listed], environment: "load", onRefused: () => undefined });

const refused = (sent: Promise<unknown>) => expect(sent).rejects.toMatchObject({ code: AM3601 });

const DISPATCHERS: Record<string, () => Dispatcher> = {
  ProxyAgent: () => new ProxyAgent(listed),
  EnvHttpProxyAgent: () => new EnvHttpProxyAgent({ httpProxy: listed, noProxy: "" }),
  RetryAgent: () => new RetryAgent(new Agent()),
};

describe.each(Object.entries(DISPATCHERS))("a %s as the global dispatcher, under the guard", (_name, make) => {
  it("refuses an unlisted origin, allows a listed one, and closes", async () => {
    const before = getGlobalDispatcher();
    const own = make();
    setGlobalDispatcher(own);
    const guard = guardListed();
    try {
      const current = getGlobalDispatcher();
      await refused(fetch(`${unlisted}/menu`));
      // `request` calls the dispatcher's own `dispatch` from inside.
      await refused(current.request({ origin: unlisted, path: "/menu", method: "GET" }));
      expect(hits).toBe(0);
      expect((await fetch(`${listed}/menu`)).status).toBe(200);
      const { statusCode, body } = await current.request({ origin: listed, path: "/menu", method: "GET" });
      await body.dump();
      expect(statusCode).toBe(200);
      await current.close();
      await current.destroy();
    } finally {
      guard.uninstall();
      setGlobalDispatcher(before);
    }
  });
});

describe("a dispatch that names no origin", () => {
  it("is refused, since a dispatcher bound to an origin would send it there", async () => {
    const before = getGlobalDispatcher();
    const own = new Client(unlisted);
    setGlobalDispatcher(own);
    const guard = guardListed();
    try {
      await refused(getGlobalDispatcher().request({ path: "/menu", method: "GET" }));
      expect(hits).toBe(0);
    } finally {
      guard.uninstall();
      setGlobalDispatcher(before);
      await own.close();
    }
  });
});

describe("a fetch input that is neither a string, a URL nor a Request", () => {
  /** `fetch` sends to what such an input reads as. */
  const readingAs = (address: string) => ({ toString: () => address }) as unknown as string;

  it("is checked as what fetch would send to, with a dispatcher of its own too", async () => {
    const own = new Agent();
    const guard = guardListed();
    try {
      await refused(fetch(readingAs(`${unlisted}/menu`), { dispatcher: own } as RequestInit));
      await refused(
        fetch({ url: `${listed}/menu`, toString: () => `${unlisted}/menu` } as unknown as string, { dispatcher: own } as RequestInit)
      );
      expect(hits).toBe(0);
      expect((await fetch(readingAs(`${listed}/menu`))).status).toBe(200);
    } finally {
      guard.uninstall();
      await own.close();
    }
  });

  it("is refused when it reads as no absolute URL", async () => {
    const guard = guardListed();
    try {
      await refused(fetch("/menu"));
      await refused(fetch(readingAs("menu")));
      expect(hits).toBe(0);
    } finally {
      guard.uninstall();
    }
  });
});

describe("a Request that carries a dispatcher of its own", () => {
  it("has every hop of a redirect checked", async () => {
    const own = new Agent();
    const guard = guardListed();
    try {
      await refused(fetch(new Request(`${listed}/moved`, { dispatcher: own } as RequestInit)));
      expect(hits).toBe(0);
      expect((await fetch(new Request(`${listed}/menu`, { method: "POST", body: "{}" }))).status).toBe(200);
    } finally {
      guard.uninstall();
      await own.close();
    }
  });
});

describe("a redirect interceptor composed onto the global dispatcher", () => {
  let elsewhere: Server;
  let moving: Server;
  let from = "";
  let reached = 0;
  beforeAll(async () => {
    elsewhere = createServer((_request, response) => {
      reached += 1;
      response.end("{}");
    });
    await new Promise<void>((resolve) => elsewhere.listen(0, "127.0.0.1", resolve));
    moving = createServer((_request, response) => {
      response.writeHead(302, { location: `http://127.0.0.1:${(elsewhere.address() as AddressInfo).port}/menu` });
      response.end();
    });
    await new Promise<void>((resolve) => moving.listen(0, "127.0.0.1", resolve));
    from = `http://127.0.0.1:${(moving.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    for (const each of [moving, elsewhere]) {
      each.closeAllConnections();
      await new Promise((resolve) => each.close(resolve));
    }
  });

  const composed: Record<string, [() => Dispatcher, object]> = {
    "with a limit of its own": [() => new Agent().compose(interceptors.redirect({ maxRedirections: 3 })), {}],
    "given its limit by the request": [() => new Agent().compose(interceptors.redirect()), { maxRedirections: 3 }],
    "under a retry": [() => new Agent().compose(interceptors.redirect({ maxRedirections: 3 }), interceptors.retry()), {}],
  };

  it.each(Object.entries(composed))("%s sends no hop unchecked from request()", async (_name, [make, extra]) => {
    const before = getGlobalDispatcher();
    const own = make();
    setGlobalDispatcher(own);
    const guard = installTargetGuard({ targets: [from], environment: "load", onRefused: () => undefined });
    reached = 0;
    try {
      const { statusCode, body } = await request(`${from}/menu`, extra);
      await body.dump();
      expect(reached).toBe(0);
      // The hop is not made: the redirect comes back to the caller.
      expect(statusCode).toBe(302);
    } finally {
      guard.uninstall();
      setGlobalDispatcher(before);
      await own.close();
    }
  });

  it("has each hop checked when it is composed during the load", async () => {
    const before = getGlobalDispatcher();
    // This package's undici, not Node's own, whose dispatcher does not take the handlers an interceptor here passes on.
    const own = new Agent();
    setGlobalDispatcher(own);
    const refusals: TargetRefusal[] = [];
    const guard = installTargetGuard({ targets: [from], environment: "load", onRefused: (refusal) => void refusals.push(refusal) });
    reached = 0;
    try {
      setGlobalDispatcher(getGlobalDispatcher().compose(interceptors.redirect({ maxRedirections: 3 })));
      // The interceptor reports the refusal of its own hop as an error of its own; the load is told AM3601.
      await expect(request(`${from}/menu`)).rejects.toThrow();
      expect(refusals.map((refusal) => (refusal.error as { code?: string }).code)).toEqual([AM3601]);
      expect(reached).toBe(0);
    } finally {
      guard.uninstall();
      setGlobalDispatcher(before);
      await own.close();
    }
  });
});

describe("a global dispatcher set while the load runs", () => {
  it.each(["scenario.started", "hook.started", "hook.completed", "step.started", "step.completed"])(
    "is guarded from the next %s",
    async (type) => {
      const before = getGlobalDispatcher();
      const guard = guardListed();
      const own = new Agent();
      try {
        setGlobalDispatcher(own);
        await getEventDispatcher().dispatch({ type } as unknown as TestEvent);
        await refused(request(`${unlisted}/menu`));
        expect(hits).toBe(0);
      } finally {
        guard.uninstall();
        setGlobalDispatcher(before);
        await own.close();
      }
    }
  );
});
