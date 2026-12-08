import { describe, expect, it } from "vitest";

import { HTTP } from "../http";
import type { HTTPRequest } from "../http-request";
import type { HTTPPlugin } from "../plugins";
import type { HTTPTransport, HTTPTransportResponse } from "../transport";
import type { HTTPAdditionalOptions, StatusCode } from "../types";

/** A transport that keeps what it was asked to send and answers 200. */
function recorder() {
  const sent: { url: string; headers: Record<string, string>; signal: AbortSignal | undefined }[] = [];
  const transport: HTTPTransport = {
    async send<TRequest, TResponse>(
      request: HTTPRequest<TRequest>,
      options: HTTPAdditionalOptions<Record<string, unknown>>
    ): Promise<HTTPTransportResponse<TResponse>> {
      sent.push({
        url: request.fullUrl,
        headers: { ...request.headers },
        signal: (options as { signal?: AbortSignal }).signal,
      });
      return { status: 200 as StatusCode, statusText: "OK", headers: {}, data: {} as unknown as TResponse };
    },
  };
  return { sent, transport };
}

describe("http.with(...)", () => {
  it("returns a new client and leaves the original as it was", async () => {
    const { sent, transport } = recorder();
    const http = HTTP.create({ transport, baseUrl: "https://orders.example/api", headers: { "x-team": "cafe" } });
    const admin = http.with({ baseUrl: "https://admin.example", headers: { "x-admin": "yes" } });

    expect(admin).not.toBe(http);
    await http.route("v1", "menu").get();
    await admin.route("v1", "menu").get();

    expect(sent.map((entry) => entry.url)).toEqual(["https://orders.example/api/v1/menu", "https://admin.example/v1/menu"]);
    expect(sent[0]?.headers).toEqual({ "x-team": "cafe" });
    expect(sent[1]?.headers).toEqual({ "x-team": "cafe", "x-admin": "yes" });
  });

  it("withoutHeader(name) drops a header the client inherited, and only on the client it returns", async () => {
    const { sent, transport } = recorder();
    const http = HTTP.create({ transport, baseUrl: "https://one.example", headers: { "api-key": "k", "x-team": "cafe" } });
    await http.with({ baseUrl: "https://two.example", headers: { "x-other": "1" } }).withoutHeader("api-key").get();
    await http.get();
    expect(sent[0]?.headers).toEqual({ "x-team": "cafe", "x-other": "1" });
    expect(sent[1]?.headers).toEqual({ "api-key": "k", "x-team": "cafe" });
  });

  it("keeps a route written before it, and joins it to the new base URL", async () => {
    const { sent, transport } = recorder();
    const prefix = HTTP.create({ transport, baseUrl: "https://one.example" }).route("v1", "menu");
    await prefix.with({ baseUrl: "https://two.example" }).get();
    expect(sent[0]?.url).toBe("https://two.example/v1/menu");
  });

  it("skips a header whose value is undefined, so an optional value needs no `if`", async () => {
    const { sent, transport } = recorder();
    const token: string | undefined = undefined;
    await HTTP.create({ transport, baseUrl: "https://one.example", headers: { "x-token": token, "x-kept": "1" } }).get();
    expect(sent[0]?.headers).toEqual({ "x-kept": "1" });
  });

  it("changes only what it is given: a spec, a timeout and a retry policy are inherited otherwise", async () => {
    const { transport } = recorder();
    const spec = { name: "cafe", hash: "sha256:1", match: () => undefined };
    const base = HTTP.create({ transport, baseUrl: "https://one.example", spec, timeout: 5_000 });
    const seen: unknown[] = [];
    const watcher: HTTPPlugin = { onRequest: ({ exchange }) => void seen.push(exchange?.spec?.name) };
    const derived = base.with({ baseUrl: "https://two.example" }).plugin(watcher);
    await derived.get();
    expect(seen).toEqual(["cafe"]);
    await derived.with({ spec: null }).get();
    expect(seen).toEqual(["cafe", undefined]);
  });

  it("shares the plugins of the client it derives from: a call through either reaches them", async () => {
    const { transport } = recorder();
    const calls: string[] = [];
    const plugin: HTTPPlugin = { onRequest: ({ request }) => void calls.push(request.fullUrl) };
    const root = HTTP.create({ transport, baseUrl: "https://one.example", plugins: [plugin] });
    await root.route("a").get();
    await root.with({ baseUrl: "https://two.example" }).route("b").get();
    await root.with({ baseUrl: "https://two.example" }).with({ baseUrl: "https://three.example" }).route("c").get();
    expect(calls).toEqual(["https://one.example/a", "https://two.example/b", "https://three.example/c"]);
  });

  it("with a signal: aborts the calls in flight, and later calls fail at once, on the client and on what it derives", async () => {
    const controller = new AbortController();
    const hung: HTTPTransport = {
      send: (_request, options) =>
        new Promise((_resolve, reject) => {
          (options as { signal?: AbortSignal }).signal?.addEventListener("abort", () => reject(new Error("aborted by signal")));
        }),
    };
    const http = HTTP.create({ transport: hung, baseUrl: "https://one.example", signal: controller.signal });
    const derived = http.with({ baseUrl: "https://two.example" });
    const pending = Promise.allSettled([http.get(), derived.get()]);
    controller.abort();
    const results = await pending;
    expect(results.map((result) => result.status)).toEqual(["rejected", "rejected"]);
    await expect(derived.route("later").get()).rejects.toMatchObject({ name: "HTTPTransportError" });
  });

  it.each(["inherited", "added", "per call"] as const)(
    "adds a signal to the inherited one, a per-call abortSignal and the timeout: aborting the %s one aborts the call",
    async (which) => {
      const controllers = { inherited: new AbortController(), added: new AbortController(), "per call": new AbortController() };
      const hung: HTTPTransport = {
        send: (_request, options) =>
          new Promise((_resolve, reject) => {
            (options as { signal?: AbortSignal }).signal?.addEventListener("abort", () => reject(new Error("aborted")));
          }),
      };
      const base = HTTP.create({ transport: hung, baseUrl: "https://one.example", signal: controllers.inherited.signal });
      const client = base.with({ signal: controllers.added.signal }).abortSignal(controllers["per call"].signal);
      const pending = client.get().then(() => "answered", () => "aborted");
      controllers[which].abort();
      expect(await pending).toBe("aborted");
    }
  );

  it("changes the timeout and the retry policy, and removes them with null", async () => {
    const { transport } = recorder();
    const base = HTTP.create({ transport, baseUrl: "https://one.example", timeout: 1, retry: { attempts: 2 } });
    const slow: HTTPTransport = {
      send: (_request, options) =>
        new Promise((_resolve, reject) => {
          (options as { signal?: AbortSignal }).signal?.addEventListener("abort", () => reject(new Error("timed out")));
          setTimeout(() => _resolve({ status: 200 as StatusCode, statusText: "", headers: {}, data: {} }), 40);
        }),
    };
    await expect(base.withTransport(slow).with({ retry: null }).get()).rejects.toBeDefined();
    await expect(base.withTransport(slow).with({ timeout: null, retry: null }).get()).resolves.toMatchObject({ status: 200 });
  });

  it("treats header names as case-insensitive: a differently cased name replaces the inherited one, and withoutHeader removes it", async () => {
    const { sent, transport } = recorder();
    const base = HTTP.create({ transport, baseUrl: "https://one.example", headers: { "api-key": "root-key", "X-Team": "cafe" } });
    await base.with({ headers: { "Api-Key": "group-key" } }).get();
    await base.withoutHeader("API-KEY").get();
    await base.header("x-TEAM", "bar").get();
    await base.headers({ "API-KEY": "other" }).get();
    // One header per name, the last casing written, and nothing of the inherited value left behind.
    expect(sent[0]?.headers).toEqual({ "Api-Key": "group-key", "X-Team": "cafe" });
    expect(sent[1]?.headers).toEqual({ "X-Team": "cafe" });
    expect(sent[2]?.headers).toEqual({ "api-key": "root-key", "x-TEAM": "bar" });
    expect(sent[3]?.headers).toEqual({ "API-KEY": "other", "X-Team": "cafe" });
  });

  it("a lazy header and a static one of the same name in another casing replace each other", async () => {
    const { sent, transport } = recorder();
    const base = HTTP.create({ transport, baseUrl: "https://one.example", headers: { "x-token": "static" } });
    await base.header("X-Token", () => "lazy").get();
    await base.header("X-Token", () => "lazy").header("x-token", "static again").get();
    await base.header("X-Token", () => "lazy").withoutHeader("X-TOKEN").get();
    expect(sent.map((entry) => entry.headers)).toEqual([{ "X-Token": "lazy" }, { "x-token": "static again" }, {}]);
  });

  it("use() on a derived client does not reach the client it was derived from, or its siblings", async () => {
    const { transport } = recorder();
    const seen: string[] = [];
    const parent = HTTP.create({ transport, baseUrl: "https://one.example" });
    const child = parent.with({ baseUrl: "https://two.example" });
    const sibling = parent.with({ baseUrl: "https://three.example" });
    child.use({ onRequest: ({ request }) => void seen.push(request.fullUrl) });
    await parent.get();
    await sibling.get();
    expect(seen).toEqual([]);
    await child.get();
    await child.route("again").get();
    expect(seen).toEqual(["https://two.example/", "https://two.example/again"]);
  });

  it("an abort during the backoff between attempts rejects at once, without another attempt", async () => {
    const failing: HTTPTransport = {
      send: () => Promise.reject(new Error("connection reset")),
    };
    const controller = new AbortController();
    const attempts: number[] = [];
    const plugin: HTTPPlugin = { onRequest: ({ exchange }) => void attempts.push(exchange?.attempt ?? 0) };
    const http = HTTP.create({
      transport: failing,
      baseUrl: "https://one.example",
      signal: controller.signal,
      retry: { attempts: 3, delay: 5_000, backoff: "fixed" },
      plugins: [plugin],
    });
    const started = performance.now();
    const pending = http.get().then(() => "answered", (error: Error) => error.name);
    // The first attempt fails at once and the call is now waiting out five seconds.
    await new Promise((resolve) => setTimeout(resolve, 50));
    controller.abort();
    expect(await pending).toBe("HTTPTransportError");
    expect(performance.now() - started).toBeLessThan(1_000);
    expect(attempts).toEqual([1]);
  });

  it("does not retry a call whose lifetime was aborted while the attempt was in flight", async () => {
    const controller = new AbortController();
    let sends = 0;
    const hung: HTTPTransport = {
      send: (_request, options) =>
        new Promise((_resolve, reject) => {
          sends += 1;
          (options as { signal?: AbortSignal }).signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    };
    const http = HTTP.create({ transport: hung, baseUrl: "https://one.example", signal: controller.signal, retry: { attempts: 3, delay: 1 } });
    const pending = http.get().then(() => "answered", (error: Error) => error.name);
    await new Promise((resolve) => setTimeout(resolve, 20));
    controller.abort();
    expect(await pending).toBe("HTTPTransportError");
    expect(sends).toBe(1);
  });

  it("removes an inherited Authorization header whatever the casing of withoutHeader's name, and leaves the parent as it was", async () => {
    const { sent, transport } = recorder();
    const base = HTTP.create({ transport, baseUrl: "https://first.example", headers: { Authorization: "Bearer synthetic-private-token" } });
    const other = base.with({ baseUrl: "https://second.example" }).withoutHeader("authorization");
    await other.get();
    await base.get();
    expect(sent[0]?.headers).toEqual({});
    expect(sent[1]?.headers).toEqual({ Authorization: "Bearer synthetic-private-token" });
  });

  it("ends a backoff whose delay callback never settles when the client's lifetime aborts, and sends no further attempt", async () => {
    const controller = new AbortController();
    let sends = 0;
    const failing: HTTPTransport = {
      send: () => {
        sends += 1;
        return Promise.reject(new Error("connection reset"));
      },
    };
    const http = HTTP.create({
      transport: failing,
      baseUrl: "https://one.example",
      signal: controller.signal,
      retry: { attempts: 3, delay: () => new Promise<number>(() => undefined) },
    });
    const pending = http.get().then(() => "answered", (error: Error) => error.name);
    const state = await Promise.race([pending, new Promise((resolve) => setTimeout(() => resolve("waiting"), 50))]);
    expect(state).toBe("waiting");
    controller.abort();
    expect(await pending).toBe("HTTPTransportError");
    expect(sends).toBe(1);
  });

  it("ends the wait for a retryOn callback that never settles when the lifetime aborts", async () => {
    const controller = new AbortController();
    const failing: HTTPTransport = { send: () => Promise.reject(new Error("connection reset")) };
    const http = HTTP.create({
      transport: failing,
      baseUrl: "https://one.example",
      signal: controller.signal,
      retry: { attempts: 3, delay: 1, retryOn: () => new Promise<boolean>(() => undefined) },
    });
    const pending = http.get().then(() => "answered", (error: Error) => error.name);
    await new Promise((resolve) => setTimeout(resolve, 30));
    controller.abort();
    expect(await pending).toBe("HTTPTransportError");
  });

  it("getSpec() reads the attached spec and template() tags the request template", async () => {
    const seen: (string | undefined)[] = [];
    const transport: HTTPTransport = {
      async send<TRequest, TResponse>(request: HTTPRequest<TRequest>): Promise<HTTPTransportResponse<TResponse>> {
        seen.push(request.template);
        return { status: 200 as StatusCode, statusText: "OK", headers: {}, data: {} as unknown as TResponse };
      },
    };
    const spec = { name: "orders", hash: "sha256:1", match: () => undefined };
    const http = HTTP.create({ transport, baseUrl: "https://orders.example", spec });
    expect(http.getSpec()).toBe(spec);
    expect(http.with({ spec: null }).getSpec()).toBeUndefined();

    await http.template("/orders/{id}").route("orders", "ord_1").get();
    await http.route("orders", "ord_2").get();
    expect(seen).toEqual(["/orders/{id}", undefined]);
  });
});
