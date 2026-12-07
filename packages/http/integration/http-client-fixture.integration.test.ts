import { AsyncLocalStorage } from "node:async_hooks";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { clearSecrets } from "@autometa/env";
import {
  createTreeEnvironment,
  defineEnv,
  defineSuite,
  e,
  getRegistry,
  readNode,
  resetRegistry,
  type HookRegistration,
  type NodeMeta,
  type StepRegistration,
} from "@autometa/suite-tree";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { HTTP, scenarioExchanges, type HttpExchangeRecord } from "../src/index";
import { httpClient } from "../src/runner";
import { sendJson, startLocalServer, type LocalServer } from "./support/local-server";

/**
 * The `http` package fixture, run the way a host runs it: the suite tree's own environment builds the world, the steps
 * call real servers on loopback, and a stand-in for the executor's attach API (the seam the ledger reads) keeps what was
 * attached to which step. The executor itself is covered by its own tests and by `examples/suite-tree-cafe`.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
interface Built {
  readonly steps: readonly { readonly handler: (world: unknown, ...args: unknown[]) => unknown }[];
  readonly environment: Record<string, any>;
}

const chainOf = (meta: NodeMeta): NodeMeta[] => (meta.parent ? [...chainOf(meta.parent), meta] : [meta]);

const build = (node: unknown): Built => {
  const meta = readNode(node) as NodeMeta;
  const registrations = getRegistry().registrations;
  return createTreeEnvironment({
    node: meta.path,
    chain: chainOf(meta),
    steps: registrations.filter((entry) => entry.kind === "step") as StepRegistration[],
    hooks: registrations.filter((entry) => entry.kind === "hook") as HookRegistration[],
  }) as unknown as Built;
};

const endScenario = async (built: Built, world: unknown): Promise<void> => {
  const plan = built.environment["getPlan"]() as { hooksById: Map<string, { type: string; options: { order?: number }; handler: (context: unknown) => unknown }> };
  const hook = [...plan.hooksById.values()].find((entry) => entry.type === "afterScenario" && entry.options.order === Number.MIN_SAFE_INTEGER);
  await hook?.handler({ world });
};

// ---- the executor's attach API, as the ledger and the capture plugin see it
interface Attached {
  readonly mediaType: string;
  readonly body: string;
  readonly name: string | undefined;
  readonly pickle: string;
  readonly step: string | undefined;
}
const API_KEY = "__AUTOMETA_EXECUTOR_ATTACH_API__";
const storage = new AsyncLocalStorage<{ context: { pickle: object & { id: string }; step: { id: string; keyword: string; text: string } }; closed: boolean }>();
let attached: Attached[] = [];

const installAttachApi = () => {
  (globalThis as Record<string, unknown>)[API_KEY] = {
    tryGetAttachmentContext: () => {
      const active = storage.getStore();
      return active && !active.closed ? active.context : undefined;
    },
    attach: async (body: string, mediaType: string, options: { name?: string } = {}) => {
      const active = storage.getStore();
      if (active && !active.closed) {
        attached.push({ mediaType, body, name: options.name, pickle: active.context.pickle.id, step: active.context.step.text });
      }
    },
  };
};

/** A scenario: its own pickle object (the ledger keys on it), and `step(text, run)` for each step it runs. */
const scenario = (id: string) => {
  const pickle = { id };
  const world: Record<string, unknown> = {};
  return {
    world,
    step: async <T>(text: string, run: () => Promise<T>): Promise<T> => {
      const active = { context: { pickle, step: { id: `${id}:${text}`, keyword: "When ", text } }, closed: false };
      try {
        return await storage.run(active, run);
      } finally {
        active.closed = true;
      }
    },
  };
};

const records = (pickle?: string): HttpExchangeRecord[] =>
  attached
    .filter((entry) => entry.mediaType === "application/vnd.autometa.http-exchange+json" && (pickle === undefined || entry.pickle === pickle))
    .map((entry) => JSON.parse(entry.body) as HttpExchangeRecord);

const SECRET = "cafe-secret-key-7731";

let dir: string;
let orders: LocalServer;
let admin: LocalServer;
const servers: LocalServer[] = [];

const useEnv = (extra = ""): void => {
  writeFileSync(
    join(dir, ".env"),
    [`API_URL=${orders.url}`, `ADMIN_API_URL=${admin.url}`, `API_KEY=${SECRET}`, extra].join("\n")
  );
  getRegistry().envContext = { root: dir, environment: "default", requirements: {}, onMissing: "skip" };
};

const env = () =>
  defineEnv({ API_URL: e.url(), ADMIN_API_URL: e.url(), API_KEY: e.string().secret() });

beforeEach(async () => {
  resetRegistry();
  clearSecrets();
  attached = [];
  installAttachApi();
  dir = mkdtempSync(join(tmpdir(), "http-fixture-"));
  const echo = (name: string) =>
    startLocalServer(({ request }, res) => sendJson(res, 200, { service: name, path: request.path, seen: request.headers["api-key"] ?? null }));
  orders = await echo("orders");
  admin = await echo("admin");
  servers.push(orders, admin);
});

afterEach(async () => {
  delete (globalThis as Record<string, unknown>)[API_KEY];
  await Promise.all(servers.splice(0).map((server) => server.close()));
  rmSync(dir, { recursive: true, force: true });
});

describe("httpClient(...) as the root's http", () => {
  it("builds the client from the node's typed env: base URL and headers come from env, and a step gets it as `http`", async () => {
    useEnv();
    const root = defineSuite({
      env: env(),
      fixtures: () => ({ http: httpClient(({ env: values }: any) => ({ baseUrl: values.API_URL, headers: { "api-key": values.API_KEY } })) }),
    } as never);
    let reply: any;
    root.When("I ask for the menu", async ({ http }: any) => {
      reply = (await http.route("v1", "menu").get()).data;
    });
    const built = build(root);
    const s = scenario("one");
    await s.step("I ask for the menu", () => built.steps[0]?.handler(s.world) as Promise<void>);
    await endScenario(built, s.world);

    expect(reply).toEqual({ service: "orders", path: "/v1/menu", seen: SECRET });
    expect(records()).toHaveLength(1);
    expect(records()[0]).toMatchObject({ method: "GET", status: 200, params: { header: ["api-key"] }, step: { text: "I ask for the menu" } });
  });

  it("takes plain options too, and an async options function", async () => {
    useEnv();
    const plain = defineSuite({ env: env(), fixtures: () => ({ http: httpClient({ baseUrl: orders.url }) }) } as never);
    const async_ = defineSuite({
      env: env(),
      fixtures: () => ({ http: httpClient(async ({ env: values }: any) => ({ baseUrl: values.ADMIN_API_URL })) }),
    } as never);
    const seen: string[] = [];
    plain.When("plain", async ({ http }: any) => void seen.push((await http.get()).data.service));
    async_.When("async", async ({ http }: any) => void seen.push((await http.get()).data.service));
    for (const [node, text] of [[plain, "plain"], [async_, "async"]] as const) {
      const built = build(node);
      const s = scenario(text);
      await s.step(text, () => built.steps[0]?.handler(s.world) as Promise<void>);
      await endScenario(built, s.world);
    }
    expect(seen).toEqual(["orders", "admin"]);
  });
});

describe("the ledger of a scenario", () => {
  const twoServices = () =>
    defineSuite({
      env: env(),
      fixtures: ({ layers }: any) =>
        layers(
          { http: httpClient(({ env: values }: any) => ({ baseUrl: values.API_URL, headers: { "api-key": values.API_KEY } })) },
          { adminApi: ({ http, env: values }: any) => http.with({ baseUrl: values.ADMIN_API_URL }) }
        ),
    } as never);

  it("lists the exchanges of the root client and of every client derived from it, in the order the calls were made", async () => {
    useEnv();
    const root = twoServices();
    root.Given("the calls", async ({ http, app }: any) => {
      await http.route("one").get();
      await app.adminApi.route("two").get();
      await http.with({ headers: { "x-extra": "1" } }).route("three").get();
      await app.adminApi.route("four").get();
    });
    const built = build(root);
    const s = scenario("order");
    await s.step("the calls", () => built.steps[0]?.handler(s.world) as Promise<void>);
    const seenFromAStep = await s.step("reading", async () => scenarioExchanges());
    await endScenario(built, s.world);

    expect(records().map((record) => record.params.header)).toEqual([["api-key"], ["api-key"], ["api-key", "x-extra"], ["api-key"]]);
    // The records a step reads back are the records that were attached.
    expect(seenFromAStep).toEqual(records());
    expect(seenFromAStep).toHaveLength(4);
    expect(admin.requests.map((request) => request.path)).toEqual(["/two", "/four"]);
    expect(orders.requests.map((request) => request.path)).toEqual(["/one", "/three"]);
  });

  it("leaks nothing between scenarios, even when two run at once", async () => {
    useEnv();
    const root = defineSuite({
      env: env(),
      fixtures: () => ({ http: httpClient(({ env: values }: any) => ({ baseUrl: values.API_URL })) }),
    } as never);
    root.When("I call it", async ({ http }: any) => {
      await http.route("a").get();
      await new Promise((resolve) => setTimeout(resolve, 15));
      await http.route("b").get();
    });
    const built = build(root);
    const first = scenario("first");
    const second = scenario("second");
    const seen: Record<string, number> = {};
    await Promise.all(
      [first, second].map((s) =>
        s.step("I call it", async () => {
          await (built.steps[0]?.handler(s.world) as Promise<void>);
          seen[s.world === first.world ? "first" : "second"] = scenarioExchanges().length;
        })
      )
    );
    await Promise.all([endScenario(built, first.world), endScenario(built, second.world)]);

    expect(seen).toEqual({ first: 2, second: 2 });
    expect(records("first")).toHaveLength(2);
    expect(records("second")).toHaveLength(2);
    // Outside a step, nothing is the running scenario's.
    expect(scenarioExchanges()).toEqual([]);
  });
});

describe("a group's override of http, and a named fixture derived from it", () => {
  it("override(...) reads the parent's client, and keeps the ledger and the redaction", async () => {
    useEnv();
    const root = defineSuite({
      env: env(),
      fixtures: () => ({ http: httpClient(({ env: values }: any) => ({ baseUrl: values.API_URL, headers: { "api-key": values.API_KEY }, capture: true })) }),
    } as never);
    const group = (root as any).group("admin-api", {
      fixtures: ({ override }: any) => ({ http: override(({ http, env: values }: any) => http.with({ baseUrl: values.ADMIN_API_URL })) }),
    });
    root.When("from the root", async ({ http }: any) => void (await http.route("r").get()));
    group.When("from the group", async ({ http }: any) => void (await http.route("g").get()));
    for (const [node, step] of [[root, "from the root"], [group, "from the group"]] as const) {
      const built = build(node);
      const s = scenario(step);
      await s.step(step, () => built.steps[node === root ? 0 : 1]?.handler(s.world) as Promise<void>);
      await endScenario(built, s.world);
    }

    expect(orders.requests.map((request) => request.path)).toEqual(["/r"]);
    expect(admin.requests.map((request) => request.path)).toEqual(["/g"]);
    expect(admin.requests[0]?.headers["api-key"]).toBe(SECRET);
    expect(records()).toHaveLength(2);
    const renderings = attached.filter((entry) => entry.mediaType === "text/plain");
    expect(renderings).toHaveLength(2);
    expect(renderings.map((entry) => entry.body).join("\n")).not.toContain(SECRET);
  });
});

describe("redaction of a secret env value", () => {
  it("masks it in the header, the URL and the body of a captured exchange, and writes it nowhere else", async () => {
    const querySecret = "q-secret-token-4402";
    useEnv(`SIGNING=${querySecret}`);
    const root = defineSuite({
      env: defineEnv({ API_URL: e.url(), ADMIN_API_URL: e.url(), API_KEY: e.string().secret(), SIGNING: e.string().secret() }),
      fixtures: () => ({
        http: httpClient(({ env: values }: any) => ({ baseUrl: values.API_URL, headers: { "api-key": values.API_KEY }, capture: true })),
      }),
    } as never);
    root.When("I send them", async ({ http, env: values }: any) => {
      await http.route("v1", "sign").param("token", values.SIGNING).data({ note: `signed with ${values.API_KEY}` }).post();
    });
    const built = build(root);
    const s = scenario("redact");
    await s.step("I send them", () => built.steps[0]?.handler(s.world) as Promise<void>);
    await endScenario(built, s.world);

    // The server did get the real values.
    expect(orders.requests[0]?.headers["api-key"]).toBe(SECRET);
    expect(orders.requests[0]?.body).toContain(SECRET);

    const rendering = attached.find((entry) => entry.mediaType === "text/plain");
    expect(rendering?.name).toBe("POST /v1/sign 200");
    const text = rendering?.body ?? "";
    expect(text).toContain("> api-key: ‹API_KEY›");
    expect(text).toContain("token=‹SIGNING›");
    expect(text).toContain("signed with ‹API_KEY›");
    // Nothing that was attached holds a secret: not the rendering, not the record, not the response body the server echoed.
    for (const entry of attached) {
      expect(entry.body).not.toContain(SECRET);
      expect(entry.body).not.toContain(querySecret);
      expect(entry.name ?? "").not.toContain(querySecret);
    }
  });

  it("attaches the record alone, and never a rendering, unless capture is asked for", async () => {
    useEnv();
    const root = defineSuite({ env: env(), fixtures: () => ({ http: httpClient(({ env: values }: any) => ({ baseUrl: values.API_URL })) }) } as never);
    root.When("I call", async ({ http }: any) => void (await http.get()));
    const built = build(root);
    const s = scenario("quiet");
    await s.step("I call", () => built.steps[0]?.handler(s.world) as Promise<void>);
    await endScenario(built, s.world);
    expect(attached.map((entry) => entry.mediaType)).toEqual(["application/vnd.autometa.http-exchange+json"]);
  });
});

describe("cancellation", () => {
  const hanging = async () => {
    const server = await startLocalServer(() => {
      // Never answers: the request stays in flight until the client gives up.
    });
    servers.push(server);
    return server;
  };

  it("aborts a call in flight when the scenario ends, and a call made after that fails at once", async () => {
    const slow = await hanging();
    useEnv();
    const root = defineSuite({ env: env(), fixtures: () => ({ http: httpClient({ baseUrl: slow.url }) }) } as never);
    let pending: Promise<unknown> | undefined;
    let client: HTTP | undefined;
    root.When("I start a slow call", ({ http }: any) => {
      client = http;
      // Not awaited: the step ends while the call is in flight.
      pending = (http as HTTP).route("slow").get().then(() => "answered", (error: Error) => error.name);
    });
    const built = build(root);
    const s = scenario("abort");
    await s.step("I start a slow call", () => built.steps[0]?.handler(s.world) as Promise<void>);
    // The call is in flight once the server has seen it: wait for that, however slow the machine is.
    for (let waited = 0; slow.requests.length === 0 && waited < 5000; waited += 10) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(slow.requests).toHaveLength(1);

    await endScenario(built, s.world);

    expect(await pending).toBe("HTTPTransportError");
    const started = performance.now();
    await expect((client as HTTP).route("later").get()).rejects.toMatchObject({ name: "HTTPTransportError" });
    expect(performance.now() - started).toBeLessThan(500);
    expect(slow.requests).toHaveLength(1);
  });

  it("aborts what a derived client has in flight too, and leaves a client of another scenario alone", async () => {
    const slow = await hanging();
    useEnv();
    const root = defineSuite({ env: env(), fixtures: () => ({ http: httpClient({ baseUrl: orders.url }) }) } as never);
    const outcomes: Record<string, Promise<unknown>> = {};
    root.When("I start a slow call", ({ http }: any) => {
      outcomes[String(Object.keys(outcomes).length)] = (http as HTTP)
        .with({ baseUrl: slow.url })
        .route("slow")
        .get()
        .then(() => "answered", (error: Error) => error.name);
    });
    const built = build(root);
    const ended = scenario("ended");
    const alive = scenario("alive");
    await ended.step("one", () => built.steps[0]?.handler(ended.world) as Promise<void>);
    await alive.step("two", () => built.steps[0]?.handler(alive.world) as Promise<void>);
    await new Promise((resolve) => setTimeout(resolve, 30));

    await endScenario(built, ended.world);

    expect(await outcomes["0"]).toBe("HTTPTransportError");
    // The other scenario's call is still waiting.
    expect(await Promise.race([outcomes["1"], new Promise((resolve) => setTimeout(() => resolve("still waiting"), 50))])).toBe("still waiting");
    await endScenario(built, alive.world);
    expect(await outcomes["1"]).toBe("HTTPTransportError");
  });
});
