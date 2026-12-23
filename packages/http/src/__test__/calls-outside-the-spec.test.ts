import { AsyncLocalStorage } from "node:async_hooks";

import { sharedState } from "@autometa/errors";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { HTTP } from "../http";
import type { HTTPRequest } from "../http-request";
import { ledgerPlugin } from "../ledger/ledger";
import { HTTP_EXCHANGE_MEDIA_TYPE, type HttpExchangeRecord } from "../ledger/record";
import { httpClient } from "../runner";
import { capturePlugin } from "../runner/capture";
import type { HttpSpec } from "../spec";
import type { HTTPTransport, HTTPTransportResponse } from "../transport";
import type { StatusCode } from "../types";

/**
 * A call outside the API under test (a signed URL, a storage emulator, a health check) is recorded, masked and retried
 * like any other, and counts as "without a spec" in the coverage. Two things are pinned here:
 *
 * - a client derived from the API's client with `.withSpec(null)` sends the API's credentials to the API's own origin and
 *   to no other (D-194), and keeps the API client's plugins, so the call is still recorded;
 * - a client built for another origin, with no credentials, sends none.
 */
const SIGNATURE = "sig-9f8e7d6c5b4a";
const API_TOKEN = "Bearer api-token-7f3a";

const attachApi = sharedState<unknown>("@autometa/executor/attach-api", 1, "@autometa/http");
const storage = new AsyncLocalStorage<{ context: object }>();
let attached: { mediaType: string; body: string }[] = [];
let replies: (number | Error)[] = [];
let sent: { url: string; headers: Record<string, string> }[] = [];

beforeEach(() => {
  attached = [];
  replies = [];
  sent = [];
  attachApi.set({
    tryGetAttachmentContext: () => storage.getStore()?.context,
    attach: async (body: string, mediaType: string) => {
      attached.push({ mediaType, body });
    },
  });
  httpClient().factory({ cleanup: { add: () => undefined } } as never);
});
afterEach(() => {
  attachApi.clear();
});

const transport = (): HTTPTransport => ({
  async send<_TRequest, TResponse>(request: HTTPRequest<_TRequest>): Promise<HTTPTransportResponse<TResponse>> {
    sent.push({ url: request.fullUrl, headers: { ...request.headers } });
    const next = replies.shift() ?? 200;
    if (next instanceof Error) throw next;
    const status = next;
    return {
      status: status as StatusCode,
      statusText: status === 200 ? "OK" : "Service Unavailable",
      headers: { "content-type": "application/json" },
      data: { ok: status === 200 } as unknown as TResponse,
    };
  },
});

const inStep = <T>(run: () => Promise<T>): Promise<T> =>
  storage.run({ context: { pickle: { id: "p-1" }, step: { id: "s-1", keyword: "When ", text: "I fetch the photo" } } }, run);

const records = (): HttpExchangeRecord[] =>
  attached
    .filter((entry) => entry.mediaType === HTTP_EXCHANGE_MEDIA_TYPE)
    .map((entry) => JSON.parse(entry.body) as HttpExchangeRecord);

const captured = (): string => attached.filter((entry) => entry.mediaType === "text/plain").map((entry) => entry.body).join("\n");

// A spec of the shop's own API that documents one operation and nothing else.
const shopSpec: HttpSpec = {
  name: "shop",
  hash: "sha256:shop-spec",
  match: (method, path) => (method === "GET" && path === "/orders" ? { operationId: "listOrders", template: "/orders", ambiguous: false } : undefined),
};

// The API client: its spec, its base URL and the credential every call to the API sends.
const shop = () =>
  HTTP.create({
    transport: transport(),
    plugins: [ledgerPlugin(), capturePlugin()],
    spec: shopSpec,
    headers: { authorization: API_TOKEN },
  }).url("https://shop.example.test");

// A client for another origin, built with no credentials and no spec: the fixture a suite keeps for storage calls.
const storageClient = () =>
  HTTP.create({ transport: transport(), plugins: [ledgerPlugin(), capturePlugin()] }).url("https://storage.example.test");

const SIGNED = `https://photos.example.test/cups/latte.jpg?X-Goog-Signature=${SIGNATURE}&X-Goog-Expires=300`;

describe("a call outside the API, through a client with no spec", () => {
  it("is recorded with no spec fields, so it is not counted against the API's operations", async () => {
    await inStep(() => shop().route("orders").get());
    await inStep(() => shop().withSpec(null).route("health").get());

    const [api, health] = records();
    expect(api).toMatchObject({ spec: "shop", specHash: "sha256:shop-spec", match: "matched", operationId: "listOrders" });
    expect(health).toMatchObject({ match: "undocumented" });
    expect(health).not.toHaveProperty("spec");
    expect(health).not.toHaveProperty("specHash");
    expect(health).not.toHaveProperty("operationId");
  });

  it("masks a signed URL's signature in the record and in the capture, as it does for any client", async () => {
    await inStep(() => storageClient().with({ baseUrl: SIGNED }).get());

    expect(sent[0]?.url).toContain(SIGNATURE);
    expect(JSON.stringify(records())).not.toContain(SIGNATURE);
    expect(captured()).not.toContain(SIGNATURE);
  });

  it("is retried by the retry settings given on the client, and the record counts the attempts", async () => {
    replies = [new Error("reset"), 200];

    const response = await inStep(() => storageClient().retry({ attempts: 2, delay: 0 }).route("health").get());

    expect(response.status).toBe(200);
    expect(records()[0]).toMatchObject({ attempts: 2, match: "undocumented" });
  });

  it("keeps the retry settings of the client it was derived from", async () => {
    replies = [new Error("reset"), 200];

    const response = await inStep(() => shop().retry({ attempts: 2, delay: 0 }).withSpec(null).route("health").get());

    expect(response.status).toBe(200);
    expect(records()[0]).toMatchObject({ attempts: 2, match: "undocumented" });
  });

  it("leaves the client it was derived from as it was: its spec, its base URL", async () => {
    const api = shop();

    await inStep(() => api.withSpec(null).url("https://storage.example.test/bucket/cup.jpg").get());
    await inStep(() => api.route("orders").get());

    expect(records().map((record) => [record.spec, record.match])).toEqual([
      [undefined, "undocumented"],
      ["shop", "matched"],
    ]);
    expect(api.getSpec()).toBe(shopSpec);
  });
});

describe("credentials on a call outside the API", () => {
  it("a derived client sends none of them to another origin, and the call is still recorded and captured", async () => {
    await inStep(() => shop().withSpec(null).url(SIGNED).get());

    expect(sent).toHaveLength(1);
    expect(sent[0]?.url.startsWith("https://photos.example.test/")).toBe(true);
    expect(sent[0]?.headers).not.toHaveProperty("authorization");
    expect(records()[0]).toMatchObject({ match: "undocumented" });
    expect(captured()).toContain("photos.example.test");
    expect(captured()).not.toContain("authorization");
  });

  it("a derived client keeps them for the API's own origin", async () => {
    await inStep(() => shop().withSpec(null).route("health").get());

    expect(sent[0]?.headers.authorization).toBe(API_TOKEN);
  });

  it("a client built for another origin sends none of the API's credentials", async () => {
    await inStep(() => storageClient().with({ baseUrl: SIGNED }).get());

    expect(sent).toHaveLength(1);
    expect(sent[0]?.url.startsWith("https://photos.example.test/")).toBe(true);
    expect(Object.keys(sent[0]?.headers ?? {}).map((name) => name.toLowerCase())).not.toContain("authorization");
    expect(records()[0]).toMatchObject({ match: "undocumented" });
  });
});
