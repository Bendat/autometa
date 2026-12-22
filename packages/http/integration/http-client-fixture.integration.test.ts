import { AsyncLocalStorage } from "node:async_hooks";
import { inspect } from "node:util";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { clearSecrets } from "@autometa/env";
import { sharedState } from "@autometa/errors";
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

import { HTTP, HTTPError, scenarioExchanges, type HttpExchangeRecord } from "../src/index";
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
    feature: { name: "Feature", tags: [], uri: "features/test.feature" },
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
const attachApi = sharedState<unknown>("@autometa/executor/attach-api", 1, "@autometa/http");
const storage = new AsyncLocalStorage<{ context: { pickle: object & { id: string }; step: { id: string; keyword: string; text: string } }; closed: boolean }>();
let attached: Attached[] = [];

const installAttachApi = () => {
  attachApi.set({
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
  });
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
    [`API_URL=${orders.url}`, `BACK_OFFICE_URL=${admin.url}`, `API_KEY=${SECRET}`, extra].join("\n")
  );
  getRegistry().envContext = { root: dir, environment: "default", requirements: {}, onMissing: "skip" };
};

const env = () =>
  defineEnv({ API_URL: e.url(), BACK_OFFICE_URL: e.url(), API_KEY: e.string().secret() });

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
  attachApi.clear();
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
      fixtures: () => ({ http: httpClient(async ({ env: values }: any) => ({ baseUrl: values.BACK_OFFICE_URL })) }),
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
          { backOffice: ({ http, env: values }: any) => http.with({ baseUrl: values.BACK_OFFICE_URL, keepCredentials: true }) }
        ),
    } as never);

  it("lists the exchanges of the root client and of every client derived from it, in the order the calls were made", async () => {
    useEnv();
    const root = twoServices();
    root.Given("the calls", async ({ http, app }: any) => {
      await http.route("one").get();
      await app.backOffice.route("two").get();
      await http.with({ headers: { "x-extra": "1" } }).route("three").get();
      await app.backOffice.route("four").get();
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
    const group = (root as any).group("back-office", {
      fixtures: ({ override }: any) => ({ http: override(({ http, env: values }: any) => http.with({ baseUrl: values.BACK_OFFICE_URL, keepCredentials: true })) }),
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
      env: defineEnv({ API_URL: e.url(), BACK_OFFICE_URL: e.url(), API_KEY: e.string().secret(), SIGNING: e.string().secret() }),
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

describe("a cleanup that uses the client", () => {
  it("runs while the client still works, a step's cleanup and a fixture's teardown alike, and only then are the calls cancelled", async () => {
    useEnv();
    const root = defineSuite({
      env: env(),
      fixtures: ({ layers }: any) =>
        layers(
          { http: httpClient(({ env: values }: any) => ({ baseUrl: values.API_URL })) },
          {
            order: async ({ http, cleanup }: any) => {
              await (http as HTTP).route("orders").post();
              cleanup.add("delete the order", () => (http as HTTP).route("orders", "1").delete());
              return 1;
            },
          }
        ),
    } as never);
    let client: HTTP | undefined;
    root.When("I make another order", async ({ app, http, cleanup }: any) => {
      client = http;
      void app.order;
      await (http as HTTP).route("extra").post();
      cleanup.add("delete the extra order", () => (http as HTTP).route("extra", "1").delete());
    });
    const built = build(root);
    const s = scenario("cleanups");
    await s.step("I make another order", () => built.steps[0]?.handler(s.world) as Promise<void>);
    // Cleaning up must not throw: a failed cleanup fails the scenario.
    await endScenario(built, s.world);

    expect(orders.requests.map((request) => `${request.method} ${request.path}`)).toEqual([
      "POST /orders",
      "POST /extra",
      "DELETE /extra/1",
      "DELETE /orders/1",
    ]);
    // The scenario is over now, and so is the client.
    await expect((client as HTTP).route("late").get()).rejects.toMatchObject({ name: "HTTPTransportError" });
    expect(orders.requests).toHaveLength(4);
    // The failure says why: the scenario this client belongs to has ended.
    const late = await (client as HTTP).route("later").get().catch((error: HTTPError) => error);
    expect(String((late as HTTPError).originalError)).toContain("The scenario this HTTP client belongs to has ended");
  });
});

describe("a call that fails", () => {
  const secretRoot = (extra: Record<string, unknown> = {}) =>
    defineSuite({
      env: env(),
      fixtures: () => ({
        http: httpClient(({ env: values }: any) => ({ baseUrl: values.API_URL, headers: { "api-key": values.API_KEY }, ...extra })),
      }),
    } as never);

  it("holds no secret in the error it throws: not in the request's headers or URL, as Vitest and util.inspect print it", async () => {
    useEnv();
    const root = secretRoot();
    let caught: unknown;
    root.When("I call a service that is down", async ({ http, env: values }: any) => {
      // Nothing listens on port 1.
      caught = await (http as HTTP)
        .with({ baseUrl: "http://127.0.0.1:1", keepCredentials: true })
        .route("v1", "pay")
        .param("token", values.API_KEY)
        .get()
        .catch((error: unknown) => error);
    });
    const built = build(root);
    const s = scenario("down");
    await s.step("I call a service that is down", () => built.steps[0]?.handler(s.world) as Promise<void>);
    await endScenario(built, s.world);

    expect(caught).toBeInstanceOf(HTTPError);
    const error = caught as HTTPError;
    expect(error.request.headers["api-key"]).toBe("‹API_KEY›");
    for (const text of [inspect(error, { depth: 10 }), JSON.stringify(error), error.request.fullUrl, String(error.stack)]) {
      expect(text).not.toContain(SECRET);
    }
    expect(inspect(error, { depth: 10 })).toContain("‹API_KEY›");
  });

  it("holds no secret in a server error's response either: its headers, its body and the request it answers", async () => {
    useEnv();
    const echoing = await startLocalServer((_context, res, req) => {
      res.setHeader("x-seen-key", String(req.headers["api-key"]));
      sendJson(res, 503, { echo: req.headers["api-key"], detail: `bad key ${req.headers["api-key"]}` });
    });
    servers.push(echoing);
    const root = secretRoot();
    let caught: unknown;
    root.When("I call a broken service", async ({ http }: any) => {
      caught = await (http as HTTP)
        .with({ baseUrl: echoing.url, keepCredentials: true })
        .throwOnServerError(true)
        .get()
        .catch((error: unknown) => error);
    });
    const built = build(root);
    const s = scenario("broken");
    await s.step("I call a broken service", () => built.steps[0]?.handler(s.world) as Promise<void>);
    await endScenario(built, s.world);

    const error = caught as HTTPError;
    expect(error).toBeInstanceOf(HTTPError);
    expect(error.response?.status).toBe(503);
    expect(error.response?.headers["x-seen-key"]).toBe("‹API_KEY›");
    expect(JSON.stringify(error.response?.data)).not.toContain(SECRET);
    expect(inspect(error, { depth: 10 })).not.toContain(SECRET);
  });
});

describe("the order of the ledger", () => {
  it("is the order the calls were made in, though a later call finishes first", async () => {
    useEnv();
    const staggered = await startLocalServer(async ({ request }, res) => {
      if (request.path === "/slow") {
        await new Promise((resolve) => setTimeout(resolve, 80));
      }
      sendJson(res, 200, { path: request.path });
    });
    servers.push(staggered);
    const root = defineSuite({ env: env(), fixtures: () => ({ http: httpClient({ baseUrl: staggered.url, capture: true }) }) } as never);
    let listed: readonly HttpExchangeRecord[] = [];
    root.When("I ask two things at once", async ({ http }: any) => {
      await Promise.all([(http as HTTP).route("slow").header("x-first", "1").get(), (http as HTTP).route("fast").get()]);
      listed = scenarioExchanges();
    });
    const built = build(root);
    const s = scenario("parallel");
    await s.step("I ask two things at once", () => built.steps[0]?.handler(s.world) as Promise<void>);
    await endScenario(built, s.world);

    expect(listed.map((record) => record.params.header)).toEqual([["x-first"], []]);
    // The attachments are made as the calls finish.
    expect(attached.filter((entry) => entry.mediaType === "text/plain").map((entry) => entry.name)).toEqual(["GET /fast 200", "GET /slow 200"]);
  });
});

describe("what the capture rendering shows of a secret in awkward places", () => {
  const rootWith = (capture: unknown, envDecl = env()) =>
    defineSuite({
      env: envDecl,
      fixtures: () => ({ http: httpClient(({ env: values }: any) => ({ baseUrl: values.API_URL, headers: { "api-key": values.API_KEY }, capture })) }),
    } as never);
  const secretsEnv = () =>
    defineEnv({ API_URL: e.url(), BACK_OFFICE_URL: e.url(), API_KEY: e.string().secret(), PASSWORD: e.string().secret() });

  const run = async (root: any, text: string, body: (world: any) => Promise<unknown>) => {
    root.When(text, body);
    const built = build(root);
    const s = scenario(text);
    await s.step(text, () => built.steps[0]?.handler(s.world) as Promise<void>);
    await endScenario(built, s.world);
    return attached.filter((entry) => entry.mediaType === "text/plain").map((entry) => entry.body);
  };

  it("masks a query value with characters that URLSearchParams writes differently (a space, and ! ~ ( ) ')", async () => {
    const password = "pa!ss~word(1)'x y";
    useEnv(`PASSWORD=${password}`);
    const [text] = await run(rootWith(true, secretsEnv()), "a query", ({ http, env: values }) =>
      (http as HTTP).route("login").param("password", values.PASSWORD).get()
    );
    expect(text).toContain("password=‹PASSWORD›");
    expect(text).not.toContain("pa%21ss");
    expect(text).not.toContain("x+y");
  });

  it("masks the password of a Basic credential, whatever the user name's length does to the base64", async () => {
    const password = "hunter2-hunter2";
    useEnv(`PASSWORD=${password}`);
    const [text] = await run(rootWith(true, secretsEnv()), "basic auth", ({ http, env: values }) =>
      (http as HTTP).header("Authorization", `Basic ${Buffer.from(`bob:${values.PASSWORD}`).toString("base64")}`).get()
    );
    expect(text).toContain("> authorization: Basic bob:‹PASSWORD›");
    expect(text).not.toContain(Buffer.from(`bob:${password}`).toString("base64"));
    expect(orders.requests[0]?.headers["authorization"]).toBe(`Basic ${Buffer.from(`bob:${password}`).toString("base64")}`);
  });

  it("masks a secret that the cut of a long body would have split, and one inside a binary body", async () => {
    useEnv();
    const long = `${"x".repeat(30)}${SECRET}${"y".repeat(30)}`;
    const [cut, binary] = await run(rootWith({ bodyLimit: 40 }), "bodies", async ({ http }) => {
      await (http as HTTP).data(long).post();
      await (http as HTTP).data(Buffer.from(`token=${SECRET}`)).post();
    });
    // The cut is made after the masking, so no part of the secret is left in the excerpt.
    expect(cut).not.toContain(SECRET.slice(0, 8));
    expect(cut).toContain("more characters");
    expect(binary).toContain("token=‹API_KEY›");
    expect(binary).not.toContain("[116,111");
  });

  it("does not list a header that this call removed with `headers: { name: null }`", async () => {
    useEnv();
    const [text] = await run(rootWith(true), "no key", ({ http }) => (http as HTTP).get({ headers: { "API-KEY": null } } as never));
    expect(text).not.toContain("api-key");
    expect(orders.requests[0]?.headers["api-key"]).toBeUndefined();
  });

  it("masks a body that is itself the secret when the limit is shorter than it, for a request and for a response", async () => {
    const token = "synthetic-private-token-123";
    useEnv(`PASSWORD=${token}`);
    const echoing = await startLocalServer(({ request }, res) => sendJson(res, 200, request.body));
    servers.push(echoing);
    const root = defineSuite({
      env: secretsEnv(),
      fixtures: () => ({ http: httpClient(({ env: values }: any) => ({ baseUrl: echoing.url, capture: { bodyLimit: 10 }, headers: { "x-n": values.PASSWORD.length.toString() } })) }),
    } as never);
    const [text] = await run(root, "echo", ({ http, env: values }) => (http as HTTP).data(values.PASSWORD).post());
    // The request body is the raw token, the response a JSON string of it: both are masked before the cut.
    expect(text).not.toContain("synthetic");
    expect(text.match(/‹PASSWORD›/g)?.length).toBeGreaterThanOrEqual(2);
  });
});

describe("what the capture rendering shows of a response that is not JSON (D-163)", () => {
  it("shows a binary body as its size and type, and a text body as text", async () => {
    useEnv();
    const files = await startLocalServer((_, res, req) => {
      const path = new URL(req.url ?? "/", "http://localhost").pathname;
      if (path === "/logo") {
        // Valid UTF-8, but declared binary: it is never shown as text.
        res.writeHead(200, { "content-type": "image/png" });
        res.end(Buffer.from("token=visible?"));
        return;
      }
      res.writeHead(200, { "content-type": "text/csv" });
      res.end("id,total\n1,42\n");
    });
    servers.push(files);
    const root = defineSuite({
      env: env(),
      fixtures: () => ({ http: httpClient({ baseUrl: files.url, capture: true }) }),
    } as never);
    (root as any).When("files", async ({ http }: { http: HTTP }) => {
      await http.route("logo").get();
      await http.route("report").get();
    });
    const built = build(root);
    const s = scenario("files");
    await s.step("files", () => built.steps[0]?.handler(s.world) as Promise<void>);
    await endScenario(built, s.world);
    const [logo, report] = attached.filter((entry) => entry.mediaType === "text/plain").map((entry) => entry.body);
    expect(logo).toContain("14 bytes of image/png");
    expect(logo).not.toContain("token=visible");
    expect(report).toContain("id,total\n1,42");
  });
});
