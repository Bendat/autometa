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
});
