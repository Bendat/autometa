/**
 * A load's allow-list after redirects (PF35): every hop is checked before it is sent, however the request is made. Three
 * loopback servers: `A` and `A2` are listed, `B` is not, and counts what reaches it, connections included.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { createFetchTransport, HTTP } from "@autometa/http";
import { installDefaultTransport } from "@autometa/http/internal";
import { createUndiciTransport } from "@autometa/http/undici";
import { Agent, getGlobalDispatcher, setGlobalDispatcher } from "undici";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { AM3601, installTargetGuard, type TargetRefusal } from "./targets";

interface Listening {
  readonly server: Server;
  readonly origin: string;
}

const listen = async (answer: (path: string) => string | undefined, seen: () => void): Promise<Listening> => {
  const server = createServer((request, response) => {
    seen();
    const location = answer(request.url ?? "/");
    if (location === undefined) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end('{"ok":true}');
    } else {
      response.writeHead(302, { location });
      response.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return { server, origin: `http://127.0.0.1:${port}` };
};

const close = async ({ server }: Listening): Promise<void> => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
};

let a: Listening;
let a2: Listening;
let b: Listening;
let requestsAtB = 0;
let connectionsAtB = 0;

beforeAll(async () => {
  b = await listen(
    () => undefined,
    () => (requestsAtB += 1)
  );
  b.server.on("connection", () => (connectionsAtB += 1));
  a2 = await listen(
    () => undefined,
    () => undefined
  );
  const redirects: Record<string, () => string> = {
    "/to-b": () => `${b.origin}/menu`,
    "/chain": () => "/to-b",
    "/same": () => "/menu",
    "/to-a2": () => `${a2.origin}/menu`,
    "/via-a2": () => `${a2.origin}/menu`,
  };
  a = await listen(
    (path) => redirects[path]?.(),
    () => undefined
  );
});
afterAll(async () => {
  await Promise.all([close(a), close(a2), close(b)]);
});
beforeEach(() => {
  requestsAtB = 0;
  connectionsAtB = 0;
});

/** How a request is made: what is set up before the guard is installed returns what sends, once it is. */
interface Sender {
  readonly name: string;
  readonly prepare: () => Prepared;
}
interface Prepared {
  readonly send: (url: string) => Promise<number>;
  readonly done?: () => Promise<void>;
}

const throughClient = async (client: HTTP, url: string): Promise<number> => (await client.url(url).get()).status;

const senders: readonly Sender[] = [
  {
    name: "a client on the load's undici transport",
    prepare: () => {
      const agent = new Agent();
      const restore = installDefaultTransport(() => createUndiciTransport({ dispatcher: agent }));
      return {
        send: (url) => throughClient(HTTP.create(), url),
        done: async () => {
          restore();
          await agent.close();
        },
      };
    },
  },
  {
    name: "a client on an undici transport of its own",
    prepare: () => {
      const transport = createUndiciTransport();
      return { send: (url) => throughClient(HTTP.create({ transport }), url), done: () => transport.close() };
    },
  },
  {
    name: "a client on a fetch transport made after the guard",
    prepare: () => ({ send: (url) => throughClient(HTTP.create({ transport: createFetchTransport() }), url) }),
  },
  {
    name: "a client on a fetch transport made before the guard",
    prepare: () => {
      const client = HTTP.create({ transport: createFetchTransport() });
      return { send: (url) => throughClient(client, url) };
    },
  },
  {
    name: "a step calling fetch",
    prepare: () => ({ send: async (url) => (await fetch(url)).status }),
  },
  {
    name: "a step calling fetch with a dispatcher of its own",
    prepare: () => {
      const agent = new Agent();
      return {
        send: async (url) => (await fetch(url, { dispatcher: agent } as RequestInit)).status,
        done: () => agent.close(),
      };
    },
  },
];

/** Sets `sender` up, installs the guard with `A` and `A2` listed, and hands both to `run`. */
const underLoad = async (
  sender: Sender,
  run: (send: Prepared["send"], refusals: TargetRefusal[]) => Promise<void>,
  // "made before the guard" is the one sender set up before it.
  before = sender.name.includes("before the guard")
): Promise<void> => {
  const early = before ? sender.prepare() : undefined;
  const refusals: TargetRefusal[] = [];
  const guard = installTargetGuard({
    targets: [a.origin, a2.origin],
    environment: "load",
    onRefused: (refusal) => void refusals.push(refusal),
  });
  const prepared = early ?? sender.prepare();
  try {
    await run(prepared.send, refusals);
  } finally {
    guard.uninstall();
    await prepared.done?.();
  }
};

const redirected = (): string =>
  `${AM3601}: A request was redirected from ${a.origin} to ${b.origin}, which the "load" environment's perf.targets ` +
  `does not list (${a.origin}, ${a2.origin}). The load stopped before sending it. ` +
  "Add the origin to environments.load.perf.targets if the load should reach it.";

describe.each(senders)("$name", (sender) => {
  it.each([
    ["a redirect to an unlisted origin", "/to-b"],
    ["a chain whose third hop is unlisted", "/chain"],
  ])("is refused at %s, and nothing reaches it", async (_what, path) => {
    await underLoad(sender, async (send, refusals) => {
      const thrown = await send(`${a.origin}${path}`).then(
        () => undefined,
        (error: unknown) => error
      );
      expect(thrown).toMatchObject({ code: AM3601, message: redirected() });
      expect(refusals.map((refusal) => `${refusal.method} ${refusal.origin}`)).toEqual([`GET ${b.origin}`]);
    });
    expect({ requestsAtB, connectionsAtB }).toEqual({ requestsAtB: 0, connectionsAtB: 0 });
  });

  it.each([
    ["the same origin", "/same"],
    ["another listed origin", "/to-a2"],
  ])("follows a redirect to %s", async (_what, path) => {
    await underLoad(sender, async (send, refusals) => {
      expect(await send(`${a.origin}${path}`)).toBe(200);
      expect(refusals).toEqual([]);
    });
  });

  it("follows a redirect to anywhere once the load is over", async () => {
    // Set up before the guard and used after it: whatever the sender kept from the load is not guarded any more.
    const prepared = sender.prepare();
    installTargetGuard({ targets: [a.origin], environment: "load", onRefused: () => undefined }).uninstall();
    try {
      expect(await prepared.send(`${a.origin}/to-b`)).toBe(200);
      expect(requestsAtB).toBe(1);
    } finally {
      await prepared.done?.();
    }
  });
});

describe("the target guard and fetch", () => {
  const fetching: Sender = { name: "fetch", prepare: () => ({ send: async (url) => (await fetch(url)).status }) };

  it("guards a fetch kept from before the load, whose refusal is the cause of fetch's failure", async () => {
    const kept = globalThis.fetch;
    await underLoad(fetching, async (_send, refusals) => {
      const thrown = await kept(`${a.origin}/to-b`).catch((error: unknown) => error);
      expect(thrown).toMatchObject({ cause: { code: AM3601 } });
      expect(refusals.map((refusal) => refusal.origin)).toEqual([b.origin]);
    });
    expect({ requestsAtB, connectionsAtB }).toEqual({ requestsAtB: 0, connectionsAtB: 0 });
  });

  it("guards a dispatcher set while the load runs, as a BeforeAll may", async () => {
    const before = getGlobalDispatcher();
    const own = new Agent();
    try {
      await underLoad(fetching, async (send) => {
        setGlobalDispatcher(own);
        await expect(send(`${a.origin}/to-b`)).rejects.toMatchObject({ code: AM3601 });
      });
      // Uninstalled, the dispatcher the step set is the one there.
      expect(getGlobalDispatcher()).toBe(own);
    } finally {
      setGlobalDispatcher(before);
      await own.close();
    }
    expect({ requestsAtB, connectionsAtB }).toEqual({ requestsAtB: 0, connectionsAtB: 0 });
  });

  it("puts the global dispatcher and fetch back", async () => {
    const dispatcher = getGlobalDispatcher();
    const original = globalThis.fetch;
    await underLoad(fetching, async (send) => {
      expect(await send(`${a.origin}/menu`)).toBe(200);
    });
    expect(getGlobalDispatcher()).toBe(dispatcher);
    expect(globalThis.fetch).toBe(original);
  });
});
